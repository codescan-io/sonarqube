/*
 * SonarQube
 * Copyright (C) 2009-2024 SonarSource SA
 * mailto:info AT sonarsource DOT com
 *
 * This program is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Lesser General Public
 * License as published by the Free Software Foundation; either
 * version 3 of the License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with this program; if not, write to the Free Software Foundation,
 * Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA.
 */
package org.sonar.server.organization;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import javax.annotation.Nullable;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.slf4j.event.Level;
import org.sonar.api.impl.utils.TestSystem2;
import org.sonar.api.testfixtures.log.LogTester;
import org.sonar.db.DbClient;
import org.sonar.db.DbSession;
import org.sonar.db.organization.IpAllowlistDao;
import org.sonar.db.organization.IpAllowlistRangeDto;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

public class OrganizationIpAccessTest {

  private static final long WALL_NOW = 1_700_000_000_000L;
  private static final String TRUSTED_PROXIES = "sonar.web.trustedProxiesRegex";
  private static final String FEATURE_FLAG = "codescan.cloud.ipAllowlist.enabled";
  private static final String LOAD_BALANCER = "10\\.0\\.0\\.2";
  private static final String UNTRUSTED_ADDRESS_LOG = "IP allowlist cannot be enforced: CODESCAN_TRUSTED_PROXIES is not set";
  private static final String FLAG_READ_FAILED_LOG = "Cannot read codescan.cloud.ipAllowlist.enabled, so the IP allowlist stays off as it was when last read";
  private static final String RELOAD_FAILED_LOG = "Cannot reload the IP allowlist, using the last list read at most until it is 60 seconds old";

  @Rule
  public LogTester logTester = new LogTester();

  private final DbClient dbClient = mock(DbClient.class);
  private final IpAllowlistDao dao = mock(IpAllowlistDao.class);
  /** Never goes backwards; every age and deadline is measured on it. */
  private final AtomicLong clock = new AtomicLong(1_000_000L);
  /** Can be set back or forward, as an administrator or NTP does; nothing may depend on it. */
  private final TestSystem2 wallClock = new TestSystem2().setNow(WALL_NOW);
  private final Properties settings = new Properties();
  private final Set<Thread> waiters = ConcurrentHashMap.newKeySet();
  private OrganizationIpAccess underTest;

  @Before
  public void setUp() {
    logTester.setLevel(Level.INFO);
    when(dbClient.openSession(false)).thenReturn(mock(DbSession.class));
    when(dbClient.ipAllowlistDao()).thenReturn(dao);
    when(dao.selectEnabledRanges(any())).thenReturn(List.of(
      range("org-a", false, "203.0.113.0/24"),
      range("org-admins", true, "198.51.100.7/32"),
      range("org-empty", false, null)));
    setFeatureFlag("true");
    settings.setProperty("sonar.codescan.internalCidr", "10.0.0.0/16,10.1.0.0/16");
    settings.setProperty(TRUSTED_PROXIES, LOAD_BALANCER);
    underTest = access(settings);
  }

  @Test
  public void org_without_allowlist_is_never_blocked() {
    assertThat(underTest.isBlocked("org-other", "192.0.2.1", () -> false)).isFalse();
    assertThat(underTest.isBlocked("org-other", null, () -> false)).isFalse();
  }

  @Test
  public void ip_inside_list_is_allowed_and_outside_is_blocked() {
    assertThat(underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isTrue();
  }

  @Test
  public void missing_or_unparseable_client_ip_is_blocked() {
    assertThat(underTest.isBlocked("org-a", null, () -> false)).isTrue();
    assertThat(underTest.isBlocked("org-a", "", () -> false)).isTrue();
    assertThat(underTest.isBlocked("org-a", "example.com", () -> false)).isTrue();
    assertThat(underTest.isBlocked("org-a", "not an ip", () -> false)).isTrue();
  }

  @Test
  public void ipv4_mapped_ipv6_client_is_checked_as_ipv4() {
    assertThat(underTest.isBlocked("org-a", "::ffff:203.0.113.9", () -> false)).isFalse();
    assertThat(underTest.isBlocked("org-a", "::ffff:192.0.2.1", () -> false)).isTrue();
  }

  @Test
  public void upper_case_ipv6_is_checked_like_lower_case() {
    when(dao.selectEnabledRanges(any())).thenReturn(List.of(
      range("org-v6", false, "2001:db8::/32"),
      range("org-v6-upper", false, "2001:DB8::/32")));
    OrganizationIpAccess access = access(settings);

    assertThat(access.isBlocked("org-v6", "2001:DB8::1", () -> false)).isFalse();
    assertThat(access.isBlocked("org-v6-upper", "2001:db8::1", () -> false)).isFalse();
    assertThat(access.isBlocked("org-v6", "2001:dba::1", () -> false)).isTrue();
  }

  private OrganizationIpAccess accessWithDefaultRanges(String defaultRanges) {
    Properties withDefaults = new Properties();
    withDefaults.putAll(settings);
    withDefaults.setProperty(OrganizationIpAccess.DEFAULT_RANGES_PROPERTY, defaultRanges);
    return access(withDefaults);
  }

  @Test
  public void address_in_the_default_ranges_is_let_in_by_every_org_with_a_list() {
    OrganizationIpAccess access = accessWithDefaultRanges("192.0.2.0/24, 2001:db8::/32");

    assertThat(access.isBlocked("org-a", "192.0.2.1", () -> false)).isFalse();
    assertThat(access.isBlocked("org-empty", "2001:db8::1", () -> false)).isFalse();
    assertThat(access.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
    assertThat(access.isBlocked("org-a", "198.51.100.200", () -> false)).isTrue();
  }

  @Test
  public void default_ranges_let_admins_in_when_the_list_applies_to_them() {
    assertThat(accessWithDefaultRanges("192.0.2.0/24").isBlocked("org-admins", "192.0.2.1", () -> true)).isFalse();
  }

  @Test
  public void default_ranges_are_left_out_of_the_search_filter() {
    assertThat(accessWithDefaultRanges("192.0.2.0/24").blockedOrganizationUuids("192.0.2.1")).isEmpty();
  }

  @Test
  public void default_single_address_and_host_bits_are_accepted_like_codescanng_does() {
    OrganizationIpAccess access = accessWithDefaultRanges("192.0.2.7,198.51.100.9/24");

    assertThat(access.isBlocked("org-a", "192.0.2.7", () -> false)).isFalse();
    assertThat(access.isBlocked("org-a", "192.0.2.8", () -> false)).isTrue();
    assertThat(access.isBlocked("org-a", "198.51.100.200", () -> false)).isFalse();
  }

  @Test
  public void bad_or_everything_default_entry_drops_the_whole_list_and_is_logged() {
    for (String bad : new String[] {"192.0.2.0/24,garbage", "192.0.2.0/24,0.0.0.0/0", "::/0"}) {
      logTester.clear();
      OrganizationIpAccess access = accessWithDefaultRanges(bad);

      assertThat(access.isBlocked("org-a", "192.0.2.1", () -> false)).as(bad).isTrue();
      assertThat(logTester.logs(Level.WARN)).as(bad)
        .filteredOn(l -> l.contains(OrganizationIpAccess.DEFAULT_RANGES_PROPERTY)).hasSize(1);
    }
  }

  @Test
  public void default_ranges_do_not_let_hosted_mcp_past_an_org_that_refuses_it() {
    assertThat(accessWithDefaultRanges("192.0.2.0/24").isBlockedForHostedMcp("org-a")).isTrue();
  }

  @Test
  public void default_ranges_change_nothing_when_the_feature_is_off() {
    setFeatureFlag("false");

    assertThat(accessWithDefaultRanges("192.0.2.0/24").isBlocked("org-a", "198.51.100.200", () -> false)).isFalse();
  }

  @Test
  public void default_ranges_do_not_open_an_org_while_the_client_address_cannot_be_trusted() {
    Properties untrusted = new Properties();
    untrusted.setProperty(OrganizationIpAccess.DEFAULT_RANGES_PROPERTY, "192.0.2.0/24");

    assertThat(access(untrusted).isBlocked("org-a", "192.0.2.1", () -> false)).isTrue();
  }

  @Test
  public void admins_are_exempt_unless_applies_to_admins() {
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> true)).isFalse();
    assertThat(underTest.isBlocked("org-admins", "192.0.2.1", () -> true)).isTrue();
  }

  @Test
  public void enabled_org_with_no_range_blocks_everyone() {
    assertThat(underTest.isBlocked("org-empty", "203.0.113.9", () -> false)).isTrue();
  }

  @Test
  public void unparseable_stored_range_is_skipped_without_throwing() {
    when(dao.selectEnabledRanges(any())).thenReturn(List.of(
      range("org-mixed", false, "not-an-ip").setOrganizationKey("mixed").setRangeUuid("r-bad"),
      range("org-mixed", false, "203.0.113.0/24"),
      range("org-mixed", false, "203.0.113.77/24"),
      range("org-only-bad", false, "example.com/24"),
      range("org-ok", false, "198.51.100.0/24")));
    OrganizationIpAccess access = access(settings);

    assertThat(access.isBlocked("org-mixed", "203.0.113.9", () -> false)).isFalse();
    assertThat(access.isBlocked("org-mixed", "192.0.2.1", () -> false)).isTrue();
    // nothing valid is left, so the list lets nobody in: skipping never widens access
    assertThat(access.isBlocked("org-only-bad", "203.0.113.9", () -> false)).isTrue();
    assertThat(access.isBlocked("org-ok", "198.51.100.5", () -> false)).isFalse();
    assertThat(logTester.logs(Level.WARN)).anyMatch(l -> l.contains("r-bad") && l.contains("organization mixed"));
    assertThat(logTester.logs(Level.WARN)).noneMatch(l -> l.contains("not-an-ip"));
  }

  @Test
  public void unparseable_range_is_logged_with_its_event_and_organization_key() {
    when(dao.selectEnabledRanges(any())).thenReturn(List.of(
      range("org-mixed", false, "not-an-ip").setOrganizationKey("mixed").setRangeUuid("r-bad")));
    OrganizationIpAccess access = access(settings);

    List<ILoggingEvent> lines = captureLog(() -> access.isBlocked("org-mixed", "203.0.113.9", () -> false));

    assertThat(lines).singleElement().satisfies(line -> {
      assertThat(line.getMDCPropertyMap())
        .containsEntry(OrganizationIpAccess.LOG_FIELD_EVENT, "range_unparseable")
        .containsEntry(OrganizationIpAccess.LOG_FIELD_ORGANIZATION, "mixed")
        .containsEntry(OrganizationIpAccess.LOG_FIELD_RANGE, "r-bad")
        .doesNotContainValue("not-an-ip");
      assertThat(line.getFormattedMessage()).contains("range r-bad of organization mixed").doesNotContain("not-an-ip");
    });
    assertNoLogFieldsLeft();
  }

  @Test
  public void unparseable_stored_range_is_logged_once_not_on_every_reload() {
    when(dao.selectEnabledRanges(any())).thenReturn(List.of(
      range("org-mixed", false, "not-an-ip").setRangeUuid("r-bad"),
      range("org-mixed", false, "203.0.113.0/24")));
    OrganizationIpAccess access = access(settings);
    logTester.clear();

    access.isBlocked("org-mixed", "203.0.113.9", () -> false);
    clock.set(1_000_000L + 30_000L);
    access.isBlocked("org-mixed", "203.0.113.9", () -> false);
    clock.set(1_000_000L + 60_000L);
    access.isBlocked("org-mixed", "203.0.113.9", () -> false);

    verify(dao, times(3)).selectEnabledRanges(any());
    assertThat(logTester.logs(Level.WARN)).filteredOn(l -> l.contains("r-bad")).hasSize(1);
  }

  @Test
  public void blockedOrganizationUuids_lists_orgs_whose_list_misses_the_ip() {
    assertThat(underTest.blockedOrganizationUuids("203.0.113.9")).containsExactlyInAnyOrder("org-admins", "org-empty");
    assertThat(underTest.blockedOrganizationUuids("198.51.100.7")).containsExactlyInAnyOrder("org-a", "org-empty");
  }

  @Test
  public void blockedOrganizationUuids_lists_every_enabled_org_when_the_ip_is_missing() {
    assertThat(underTest.blockedOrganizationUuids(null)).containsExactlyInAnyOrder("org-a", "org-admins", "org-empty");
    assertThat(underTest.blockedOrganizationUuids("garbage")).containsExactlyInAnyOrder("org-a", "org-admins", "org-empty");
  }

  // ---- requests through the hosted MCP server ----

  @Test
  public void hosted_mcp_is_blocked_unless_the_org_allows_it() {
    stubAnOrgThatAllowsMcp();

    assertThat(underTest.isBlockedForHostedMcp("org-a")).isTrue();
    assertThat(underTest.isBlockedForHostedMcp("org-admins")).isTrue();
    assertThat(underTest.isBlockedForHostedMcp("org-empty")).isTrue();
    assertThat(underTest.isBlockedForHostedMcp("org-mcp")).isFalse();
  }

  @Test
  public void hosted_mcp_is_not_blocked_for_an_org_without_a_list_or_a_null_uuid() {
    stubAnOrgThatAllowsMcp();

    assertThat(underTest.isBlockedForHostedMcp("org-off")).isFalse();
    assertThat(underTest.isBlockedForHostedMcp(null)).isFalse();
  }

  @Test
  public void hosted_mcp_blocked_set_lists_enabled_orgs_that_refuse_mcp() {
    stubAnOrgThatAllowsMcp();

    assertThat(underTest.hostedMcpBlockedOrganizationUuids()).containsExactlyInAnyOrder("org-a", "org-admins", "org-empty");
  }

  /** The hosted MCP server's own address is never on a customer's list, so only the org's MCP choice counts. */
  @Test
  public void hosted_mcp_choice_does_not_depend_on_the_address() {
    stubAnOrgThatAllowsMcp();
    OrganizationIpAccess untrusted = untrustedAccess(null);

    assertThat(untrusted.isBlockedForHostedMcp("org-mcp")).isFalse();
    assertThat(untrusted.isBlockedForHostedMcp("org-a")).isTrue();
    assertThat(untrusted.hostedMcpBlockedOrganizationUuids()).containsExactlyInAnyOrder("org-a", "org-admins", "org-empty");
  }

  @Test
  public void flag_off_blocks_no_organization_for_hosted_mcp() {
    stubAnOrgThatAllowsMcp();
    setFeatureFlag("false");

    assertThat(underTest.isBlockedForHostedMcp("org-a")).isFalse();
    assertThat(underTest.hostedMcpBlockedOrganizationUuids()).isEmpty();
  }

  @Test
  public void failed_flag_read_before_any_successful_read_never_lets_a_hosted_mcp_request_in() {
    when(dao.selectGlobalPropertyValues(any(), eq(FEATURE_FLAG))).thenThrow(new IllegalStateException("db down"));

    assertThatThrownBy(() -> underTest.isBlockedForHostedMcp("org-a")).isInstanceOf(OrganizationIpAccessUnavailableException.class);
    assertThatThrownBy(() -> underTest.hostedMcpBlockedOrganizationUuids()).isInstanceOf(OrganizationIpAccessUnavailableException.class);
  }

  @Test
  public void failed_flag_read_after_the_flag_was_last_read_as_off_keeps_hosted_mcp_unblocked() {
    setFeatureFlag("false");
    assertThat(underTest.isBlockedForHostedMcp("org-a")).isFalse();
    when(dao.selectGlobalPropertyValues(any(), eq(FEATURE_FLAG))).thenThrow(new IllegalStateException("db down"));

    clock.set(1_000_000L + OrganizationIpAccess.MAX_STALE_MS);
    assertThat(underTest.isBlockedForHostedMcp("org-a")).isFalse();
    assertThat(underTest.hostedMcpBlockedOrganizationUuids()).isEmpty();
  }

  @Test
  public void failed_allowlist_read_never_lets_a_hosted_mcp_request_in() {
    when(dao.selectEnabledRanges(any())).thenThrow(new IllegalStateException("db down"));

    assertThatThrownBy(() -> underTest.isBlockedForHostedMcp("org-mcp")).isInstanceOf(OrganizationIpAccessUnavailableException.class);
    assertThatThrownBy(() -> underTest.hostedMcpBlockedOrganizationUuids()).isInstanceOf(OrganizationIpAccessUnavailableException.class);
  }

  @Test
  public void snapshot_is_reused_for_30_seconds_then_reloaded() {
    underTest.isBlocked("org-a", "192.0.2.1", () -> false);
    clock.set(1_000_000L + 29_999L);
    underTest.isBlocked("org-a", "192.0.2.1", () -> false);
    verify(dao, times(1)).selectEnabledRanges(any());

    clock.set(1_000_000L + 30_000L);
    underTest.isBlocked("org-a", "192.0.2.1", () -> false);
    verify(dao, times(2)).selectEnabledRanges(any());
  }

  @Test
  public void failed_load_is_thrown_to_the_caller_and_not_cached() {
    when(dao.selectEnabledRanges(any())).thenThrow(new IllegalStateException("db down"));

    assertThatThrownBy(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isInstanceOf(OrganizationIpAccessUnavailableException.class);

    doReturn(List.of(range("org-a", false, "203.0.113.0/24"))).when(dao).selectEnabledRanges(any());
    assertThat(underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isTrue();
  }

  @Test
  public void database_session_is_always_closed() {
    DbSession session = mock(DbSession.class);
    when(dbClient.openSession(false)).thenReturn(session);

    underTest.isBlocked("org-a", "192.0.2.1", () -> false);

    verify(session).close();
  }

  // ---- global feature flag codescan.cloud.ipAllowlist.enabled ----

  @Test
  public void flag_off_blocks_no_organization() {
    setFeatureFlag("false");

    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isFalse();
    assertThat(underTest.isBlocked("org-admins", "192.0.2.1", () -> true)).isFalse();
    assertThat(underTest.isBlocked("org-empty", null, () -> false)).isFalse();
  }

  @Test
  public void flag_off_lists_no_blocked_organization() {
    setFeatureFlag("false");

    assertThat(underTest.blockedOrganizationUuids("192.0.2.1")).isEmpty();
    assertThat(underTest.blockedOrganizationUuids(null)).isEmpty();
  }

  @Test
  public void flag_not_set_is_off() {
    when(dao.selectGlobalPropertyValues(any(), eq(FEATURE_FLAG))).thenReturn(List.of());

    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isFalse();
    assertThat(underTest.blockedOrganizationUuids("192.0.2.1")).isEmpty();
  }

  @Test
  public void flag_with_a_value_other_than_true_is_off() {
    for (String value : new String[] {"TRUE", " true", "yes", "1", ""}) {
      setFeatureFlag(value);
      OrganizationIpAccess access = access(settings);

      assertThat(access.isBlocked("org-a", "192.0.2.1", () -> false)).as(value).isFalse();
    }
  }

  @Test
  public void flag_off_does_not_read_the_allowlist() {
    setFeatureFlag("false");
    when(dao.selectEnabledRanges(any())).thenThrow(new IllegalStateException("db down"));

    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isFalse();
    verify(dao, never()).selectEnabledRanges(any());
  }

  @Test
  public void flag_off_without_trusted_proxies_blocks_nothing_and_logs_no_error() {
    setFeatureFlag("false");
    OrganizationIpAccess access = untrustedAccess(null);
    logTester.clear();

    assertThat(access.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
    assertThat(access.isBlocked("org-admins", "198.51.100.7", () -> true)).isFalse();
    assertThat(access.blockedOrganizationUuids("203.0.113.9")).isEmpty();
    assertThat(logTester.logs(Level.ERROR)).isEmpty();
  }

  @Test
  public void failed_flag_read_before_any_successful_read_is_thrown_and_never_lets_the_request_in() {
    when(dao.selectGlobalPropertyValues(any(), eq(FEATURE_FLAG))).thenThrow(new IllegalStateException("db down"));

    assertThatThrownBy(() -> underTest.isBlocked("org-a", "192.0.2.1", () -> false))
      .isInstanceOf(OrganizationIpAccessUnavailableException.class)
      .hasRootCauseMessage("db down");
    assertThatThrownBy(() -> underTest.blockedOrganizationUuids("192.0.2.1")).isInstanceOf(OrganizationIpAccessUnavailableException.class);
  }

  @Test
  public void failed_flag_read_is_logged_with_its_event() {
    setFeatureFlag("false");
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isFalse();
    when(dao.selectGlobalPropertyValues(any(), eq(FEATURE_FLAG))).thenThrow(new IllegalStateException("db down"));
    clock.set(1_000_000L + OrganizationIpAccess.MAX_STALE_MS);

    List<ILoggingEvent> lines = captureLog(() -> underTest.isBlocked("org-a", "192.0.2.1", () -> false));

    assertThat(lines).singleElement().extracting(ILoggingEvent::getMDCPropertyMap)
      .isEqualTo(Map.of(OrganizationIpAccess.LOG_FIELD_EVENT, "feature_setting_unreadable"));
    assertNoLogFieldsLeft();
  }

  @Test
  public void failed_flag_read_after_the_flag_was_last_read_as_off_keeps_the_feature_off() {
    setFeatureFlag("false");
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isFalse();
    when(dao.selectGlobalPropertyValues(any(), eq(FEATURE_FLAG))).thenThrow(new IllegalStateException("db down"));
    logTester.clear();

    // past the age at which the last snapshot may still be used, so only the remembered value decides
    clock.set(1_000_000L + OrganizationIpAccess.MAX_STALE_MS);
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isFalse();
    assertThat(underTest.blockedOrganizationUuids(null)).isEmpty();
    verify(dao, never()).selectEnabledRanges(any());
    assertThat(logTester.logs(Level.WARN)).containsExactly(FLAG_READ_FAILED_LOG);

    clock.set(1_000_000L + OrganizationIpAccess.MAX_STALE_MS + OrganizationIpAccess.SNAPSHOT_TTL_MS);
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isFalse();
    verify(dao, times(3)).selectGlobalPropertyValues(any(), eq(FEATURE_FLAG));
  }

  @Test
  public void failed_flag_read_after_the_flag_was_last_read_as_on_is_thrown_and_never_lets_the_request_in() {
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isTrue();
    when(dao.selectGlobalPropertyValues(any(), eq(FEATURE_FLAG))).thenThrow(new IllegalStateException("db down"));

    clock.set(1_000_000L + OrganizationIpAccess.MAX_STALE_MS);
    assertThatThrownBy(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false))
      .isInstanceOf(OrganizationIpAccessUnavailableException.class)
      .hasRootCauseMessage("db down");
  }

  @Test
  public void failed_allowlist_read_after_the_flag_was_read_as_on_is_thrown_even_if_the_flag_was_off_before() {
    setFeatureFlag("false");
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isFalse();

    setFeatureFlag("true");
    when(dao.selectEnabledRanges(any())).thenThrow(new IllegalStateException("db down"));
    clock.set(1_000_000L + OrganizationIpAccess.MAX_STALE_MS);
    assertThatThrownBy(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false))
      .isInstanceOf(OrganizationIpAccessUnavailableException.class);

    // the flag was last read as on, so a failed flag read no longer counts as off
    when(dao.selectGlobalPropertyValues(any(), eq(FEATURE_FLAG))).thenThrow(new IllegalStateException("db down"));
    assertThatThrownBy(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false))
      .isInstanceOf(OrganizationIpAccessUnavailableException.class);
  }

  @Test(timeout = 30_000)
  public void slow_flag_read_after_the_flag_was_last_read_as_off_keeps_the_feature_off_for_waiting_threads() throws Exception {
    OrganizationIpAccess access = access(settings, 50L, OrganizationIpAccess.TAKEOVER_AFTER_MS);
    setFeatureFlag("false");
    assertThat(access.isBlocked("org-a", "192.0.2.1", () -> false)).isFalse();
    CountDownLatch readStarted = new CountDownLatch(1);
    CountDownLatch finishRead = new CountDownLatch(1);
    when(dao.selectGlobalPropertyValues(any(), eq(FEATURE_FLAG))).thenAnswer(invocation -> {
      readStarted.countDown();
      assertThat(finishRead.await(10, TimeUnit.SECONDS)).isTrue();
      return List.of("false");
    });
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      clock.set(1_000_000L + 55_000L);
      Future<Boolean> leader = executor.submit(() -> access.isBlocked("org-a", "192.0.2.1", () -> false));
      assertThat(readStarted.await(10, TimeUnit.SECONDS)).isTrue();

      clock.set(1_000_000L + OrganizationIpAccess.MAX_STALE_MS);
      assertThat(access.isBlocked("org-a", "192.0.2.1", () -> false)).isFalse();

      finishRead.countDown();
      assertThat(leader.get(10, TimeUnit.SECONDS)).isFalse();
    } finally {
      finishRead.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void slow_flag_read_after_the_flag_was_last_read_as_on_times_out_waiting_threads() throws Exception {
    OrganizationIpAccess access = access(settings, 50L, OrganizationIpAccess.TAKEOVER_AFTER_MS);
    assertThat(access.isBlocked("org-a", "192.0.2.1", () -> false)).isTrue();
    CountDownLatch readStarted = new CountDownLatch(1);
    CountDownLatch finishRead = new CountDownLatch(1);
    when(dao.selectGlobalPropertyValues(any(), eq(FEATURE_FLAG))).thenAnswer(invocation -> {
      readStarted.countDown();
      assertThat(finishRead.await(10, TimeUnit.SECONDS)).isTrue();
      return List.of("true");
    });
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      clock.set(1_000_000L + 55_000L);
      Future<Boolean> leader = executor.submit(() -> access.isBlocked("org-a", "192.0.2.1", () -> false));
      assertThat(readStarted.await(10, TimeUnit.SECONDS)).isTrue();

      clock.set(1_000_000L + OrganizationIpAccess.MAX_STALE_MS);
      assertThatThrownBy(() -> access.isBlocked("org-a", "192.0.2.1", () -> false))
        .isInstanceOf(OrganizationIpAccessUnavailableException.class)
        .hasMessageContaining("Timed out");

      finishRead.countDown();
      assertThat(leader.get(10, TimeUnit.SECONDS)).isTrue();
    } finally {
      finishRead.countDown();
      executor.shutdownNow();
    }
  }

  @Test
  public void takeover_waits_longer_than_the_flag_read_and_the_allowlist_read_can_both_take() {
    long statementTimeoutMs = 5_000L;

    assertThat(OrganizationIpAccess.TAKEOVER_AFTER_MS).isGreaterThan(2 * statementTimeoutMs);
  }

  @Test
  public void flag_is_read_with_the_allowlist_and_kept_for_30_seconds() {
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isTrue();

    setFeatureFlag("false");
    clock.set(1_000_000L + 29_999L);
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isTrue();

    clock.set(1_000_000L + 30_000L);
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isFalse();

    setFeatureFlag("true");
    clock.set(1_000_000L + 60_000L);
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isTrue();
    verify(dao, times(3)).selectGlobalPropertyValues(any(), eq(FEATURE_FLAG));
  }

  // ---- internal service address (same rules as codescanng's ServiceLoginDetector) ----

  @Test
  public void internal_service_address_uses_configured_ranges() {
    assertThat(underTest.isInternalServiceAddress("10.1.4.5")).isTrue();
    assertThat(underTest.isInternalServiceAddress("10.0.255.255")).isTrue();
    assertThat(underTest.isInternalServiceAddress("10.2.0.1")).isFalse();
    assertThat(underTest.isInternalServiceAddress(null)).isFalse();
    assertThat(underTest.isInternalServiceAddress("")).isFalse();
  }

  @Test
  public void internal_range_with_host_bits_is_accepted_like_codescanng_does() {
    OrganizationIpAccess access = accessWithInternal("172.31.5.9/16");

    assertThat(access.isInternalServiceAddress("172.31.200.1")).isTrue();
    assertThat(access.isInternalServiceAddress("172.32.0.1")).isFalse();
  }

  @Test
  public void ipv6_address_is_never_inside_an_ipv4_internal_range() {
    OrganizationIpAccess access = accessWithInternal("172.31.0.0/16");

    // same number as 172.31.4.5, but it is an IPv6 address
    assertThat(access.isInternalServiceAddress("::ac1f:405")).isFalse();
    assertThat(access.isInternalServiceAddress("172.31.4.5")).isTrue();
  }

  @Test
  public void ipv4_address_is_never_inside_an_ipv6_internal_range() {
    OrganizationIpAccess access = accessWithInternal("fd00::/8");

    assertThat(access.isInternalServiceAddress("fd00::5")).isTrue();
    assertThat(access.isInternalServiceAddress("0.0.0.5")).isFalse();
    assertThat(access.isInternalServiceAddress("10.0.0.5")).isFalse();
  }

  @Test
  public void ipv4_mapped_ipv6_address_is_internal_when_its_ipv4_form_is() {
    OrganizationIpAccess access = accessWithInternal("172.31.0.0/16");

    assertThat(access.isInternalServiceAddress("::ffff:172.31.4.5")).isTrue();
    assertThat(access.isInternalServiceAddress("::ffff:203.0.113.9")).isFalse();
  }

  @Test
  public void address_with_an_ipv6_zone_is_not_internal() {
    OrganizationIpAccess access = accessWithInternal("fe80::/10");

    assertThat(access.isInternalServiceAddress("fe80::1")).isTrue();
    assertThat(access.isInternalServiceAddress("fe80::1%eth0")).isFalse();
    assertThat(access.isInternalServiceAddress("fe80::1%1")).isFalse();
  }

  @Test
  public void host_name_is_never_resolved_to_decide_internal() {
    // "localhost" resolves to 127.0.0.1, which this range holds. A lookup would make this true.
    OrganizationIpAccess access = accessWithInternal("127.0.0.0/8");

    assertThat(access.isInternalServiceAddress("localhost")).isFalse();
    assertThat(access.isInternalServiceAddress("127.0.0.1")).isTrue();
  }

  @Test
  public void unparseable_address_is_not_internal() {
    OrganizationIpAccess access = accessWithInternal("0.0.0.0/0");

    for (String bad : new String[] {"garbage", "256.0.0.1", "1.2.3", "010.0.0.1", " 10.0.0.1", "10.0.0.1 ", "10.0.0.1,10.0.0.2"}) {
      assertThat(access.isInternalServiceAddress(bad)).as(bad).isFalse();
    }
  }

  @Test
  public void no_internal_ranges_configured_means_nothing_is_internal() {
    OrganizationIpAccess noInternal = access(properties(TRUSTED_PROXIES, LOAD_BALANCER));

    assertThat(noInternal.isInternalServiceAddress("10.0.0.1")).isFalse();
  }

  @Test
  public void empty_internal_setting_means_nothing_is_internal_and_is_logged_once() {
    logTester.clear();
    OrganizationIpAccess access = accessWithInternal("  ");

    assertThat(access.isInternalServiceAddress("10.0.0.1")).isFalse();
    assertThat(access.isInternalServiceAddress("10.0.0.2")).isFalse();
    assertThat(access.isInternalServiceAddress("10.0.0.3")).isFalse();

    assertThat(logTester.logs()).filteredOn(l -> l.contains(OrganizationIpAccess.INTERNAL_CIDR_PROPERTY)).hasSize(1);
  }

  @Test
  public void bad_internal_setting_means_nothing_is_internal_and_is_logged_once() {
    for (String bad : new String[] {"garbage", "10.0.0.0/33", "localhost/8", "10.0.0.1", "10.0.0.0/16,garbage", "fe80::1%eth0/64"}) {
      logTester.clear();
      OrganizationIpAccess access = accessWithInternal(bad);

      assertThat(access.isInternalServiceAddress("10.0.0.1")).as(bad).isFalse();
      assertThat(access.isInternalServiceAddress("10.0.5.5")).as(bad).isFalse();
      assertThat(access.isInternalServiceAddress("10.0.0.1")).as(bad).isFalse();

      assertThat(logTester.logs(Level.WARN)).as(bad)
        .filteredOn(l -> l.contains(OrganizationIpAccess.INTERNAL_CIDR_PROPERTY)).hasSize(1);
    }
  }

  @Test
  public void bad_internal_setting_does_not_leak_into_the_log_per_request() {
    logTester.clear();
    OrganizationIpAccess access = accessWithInternal("garbage");
    int logsAfterStartup = logTester.logs().size();

    for (int i = 0; i < 50; i++) {
      access.isInternalServiceAddress("10.0.0." + i);
    }

    assertThat(logTester.logs()).hasSize(logsAfterStartup);
  }

  // ---- blocked log line ----

  @Test
  public void blocked_log_line_is_written_at_most_once_per_org_and_ip_per_minute() {
    assertThat(underTest.shouldLogBlock("acme", "192.0.2.1")).isTrue();
    assertThat(underTest.shouldLogBlock("acme", "192.0.2.1")).isFalse();
    assertThat(underTest.shouldLogBlock("acme", "198.51.100.1")).isTrue();
    assertThat(underTest.shouldLogBlock("other", "192.0.2.1")).isTrue();

    clock.set(1_000_000L + 59_999L);
    assertThat(underTest.shouldLogBlock("acme", "192.0.2.1")).isFalse();
    clock.set(1_000_000L + 60_000L);
    assertThat(underTest.shouldLogBlock("acme", "192.0.2.1")).isTrue();
  }

  @Test
  public void logBlocked_writes_the_same_line_as_codescanng() {
    logTester.clear();

    underTest.logBlocked("acme", "192.0.2.1", "user-uuid-1");
    underTest.logBlocked("acme", "192.0.2.1", "user-uuid-1");
    underTest.logBlocked("acme", "198.51.100.1", null);

    assertThat(logTester.logs(Level.WARN)).containsExactly(
      "Request blocked by IP allowlist: organization=acme, ip=192.0.2.1, user=user-uuid-1",
      "Request blocked by IP allowlist: organization=acme, ip=198.51.100.1, user=anonymous");
  }

  @Test
  public void logBlocked_sets_the_event_organization_user_and_address_as_log_fields_and_clears_them() {
    List<ILoggingEvent> lines = captureLog(() -> underTest.logBlocked("acme", "192.0.2.1", "user-uuid-1"));

    assertThat(lines).singleElement().extracting(ILoggingEvent::getMDCPropertyMap).isEqualTo(Map.of(
      OrganizationIpAccess.LOG_FIELD_EVENT, "request_blocked",
      OrganizationIpAccess.LOG_FIELD_ORGANIZATION, "acme",
      OrganizationIpAccess.LOG_FIELD_USER, "user-uuid-1",
      OrganizationIpAccess.LOG_FIELD_CLIENT_IP, "192.0.2.1"));
    assertNoLogFieldsLeft();
  }

  @Test
  public void logHostedMcpBlocked_writes_codescanngs_line_without_an_address() {
    List<ILoggingEvent> lines = captureLog(() -> {
      underTest.logHostedMcpBlocked("acme", "user-uuid-1");
      underTest.logHostedMcpBlocked("acme", "user-uuid-2");
    });

    assertThat(lines).singleElement().satisfies(line -> {
      assertThat(line.getFormattedMessage())
        .isEqualTo("Request through the hosted MCP server blocked by IP allowlist: organization=acme, user=user-uuid-1");
      assertThat(line.getMDCPropertyMap()).isEqualTo(Map.of(
        OrganizationIpAccess.LOG_FIELD_EVENT, "hosted_mcp_request_blocked",
        OrganizationIpAccess.LOG_FIELD_ORGANIZATION, "acme",
        OrganizationIpAccess.LOG_FIELD_USER, "user-uuid-1"));
    });
    assertNoLogFieldsLeft();
  }

  @Test
  public void logBlocked_cannot_be_used_to_forge_log_lines() {
    logTester.clear();

    underTest.logBlocked("acme", "1.2.3.4\nERROR forged", "user-uuid-1");

    assertThat(logTester.logs(Level.WARN)).hasSize(1);
    assertThat(logTester.logs(Level.WARN).get(0)).doesNotContain("\n");
  }

  @Test
  public void old_log_entries_are_dropped_once_the_tracker_is_full() {
    for (int i = 0; i <= OrganizationIpAccess.MAX_TRACKED_BLOCKS; i++) {
      underTest.shouldLogBlock("org-" + i, "192.0.2.1");
    }
    clock.set(1_000_000L + 60_000L);

    underTest.shouldLogBlock("acme", "192.0.2.1");

    assertThat(underTest.trackedBlockCount()).isEqualTo(1);
  }

  @Test
  public void tracker_stops_growing_when_it_is_full_of_recent_entries() {
    for (int i = 0; i <= OrganizationIpAccess.MAX_TRACKED_BLOCKS; i++) {
      underTest.shouldLogBlock("org-" + i, "192.0.2.1");
    }
    int full = underTest.trackedBlockCount();

    assertThat(underTest.shouldLogBlock("new-org", "192.0.2.1")).isFalse();
    assertThat(underTest.trackedBlockCount()).isEqualTo(full);
  }

  // ---- null organization, clock, and a slow or failing database ----

  @Test
  public void null_organization_uuid_is_never_blocked() {
    assertThat(underTest.isBlocked(null, "192.0.2.1", () -> false)).isFalse();
    assertThat(underTest.isBlocked(null, null, () -> true)).isFalse();
  }

  @Test
  public void logBlocked_accepts_a_null_organization_key() {
    logTester.clear();

    underTest.logBlocked(null, "192.0.2.1", null);

    assertThat(logTester.logs(Level.WARN)).hasSize(1);
  }

  @Test(timeout = 30_000)
  public void older_load_finishing_after_a_newer_one_never_replaces_its_list() throws Exception {
    underTest.isBlocked("org-a", "192.0.2.1", () -> false);
    AtomicInteger calls = new AtomicInteger();
    CountDownLatch olderStarted = new CountDownLatch(1);
    CountDownLatch releaseOlder = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      if (calls.incrementAndGet() == 1) {
        olderStarted.countDown();
        assertThat(releaseOlder.await(10, TimeUnit.SECONDS)).isTrue();
        return List.of(range("org-a", false, "192.0.2.0/24"));
      }
      return List.of(range("org-a", false, "198.51.100.0/24"));
    });
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      clock.set(1_031_000L);
      Future<Boolean> older = executor.submit(() -> underTest.isBlocked("org-a", "198.51.100.5", () -> false));
      assertThat(olderStarted.await(10, TimeUnit.SECONDS)).isTrue();
      clock.set(1_031_000L + OrganizationIpAccess.TAKEOVER_AFTER_MS);
      assertThat(underTest.isBlocked("org-a", "198.51.100.5", () -> false)).as("newer load reads the new list").isFalse();

      releaseOlder.countDown();
      older.get(10, TimeUnit.SECONDS);

      assertThat(underTest.isBlocked("org-a", "198.51.100.5", () -> false)).as("the older list does not come back").isFalse();
      verify(dao, times(3)).selectEnabledRanges(any());
    } finally {
      releaseOlder.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void older_load_never_replaces_a_newer_one_that_started_at_the_same_clock_reading() throws Exception {
    // no wait before a takeover, and the clock does not move: both loads start at the same reading
    OrganizationIpAccess access = access(settings, OrganizationIpAccess.LOAD_WAIT_TIMEOUT_MS, 0L);
    AtomicInteger calls = new AtomicInteger();
    CountDownLatch olderStarted = new CountDownLatch(1);
    CountDownLatch releaseOlder = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      if (calls.incrementAndGet() == 1) {
        olderStarted.countDown();
        assertThat(releaseOlder.await(10, TimeUnit.SECONDS)).isTrue();
        return List.of(range("org-a", false, "192.0.2.0/24"));
      }
      return List.of(range("org-a", false, "198.51.100.0/24"));
    });
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      Future<Boolean> older = executor.submit(() -> access.isBlocked("org-a", "198.51.100.5", () -> false));
      assertThat(olderStarted.await(10, TimeUnit.SECONDS)).isTrue();
      assertThat(access.isBlocked("org-a", "198.51.100.5", () -> false)).as("newer load reads the new list").isFalse();

      releaseOlder.countDown();
      older.get(10, TimeUnit.SECONDS);

      assertThat(access.isBlocked("org-a", "198.51.100.5", () -> false)).as("the older list does not come back").isFalse();
      verify(dao, times(2)).selectEnabledRanges(any());
    } finally {
      releaseOlder.countDown();
      executor.shutdownNow();
    }
  }

  // ---- the wall clock is set back or forward ----

  @Test
  public void wall_clock_going_back_or_forward_causes_no_database_read() {
    OrganizationIpAccess access = productionAccess();
    access.isBlocked("org-a", "192.0.2.1", () -> false);

    for (int i = 1; i <= 100; i++) {
      wallClock.setNow(WALL_NOW + (i % 2 == 0 ? 1 : -1) * (3_600_000L + i));
      assertThat(access.isBlocked("org-a", "192.0.2.1", () -> false)).isTrue();
    }

    verify(dao, times(1)).selectEnabledRanges(any());
  }

  @Test
  public void wall_clock_going_back_with_a_failing_database_keeps_answering_from_the_snapshot() {
    OrganizationIpAccess access = productionAccess();
    access.isBlocked("org-a", "192.0.2.1", () -> false);
    when(dao.selectEnabledRanges(any())).thenThrow(new IllegalStateException("db down"));

    wallClock.setNow(WALL_NOW - 3_600_000L);

    assertThat(access.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
    verify(dao, times(1)).selectEnabledRanges(any());
  }

  @Test(timeout = 30_000)
  public void wall_clock_going_back_does_not_make_a_running_load_look_stuck() throws Exception {
    OrganizationIpAccess access = productionAccess();
    CountDownLatch loadStarted = new CountDownLatch(1);
    CountDownLatch finishLoad = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      loadStarted.countDown();
      assertThat(finishLoad.await(10, TimeUnit.SECONDS)).isTrue();
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newFixedThreadPool(2);
    try {
      executor.submit(() -> access.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(loadStarted.await(10, TimeUnit.SECONDS)).isTrue();

      wallClock.setNow(WALL_NOW - 500L);
      Future<Boolean> waiter = submitWaiter(executor, () -> access.isBlocked("org-a", "203.0.113.9", () -> false));
      awaitWaiters(1);
      finishLoad.countDown();

      assertThat(waiter.get(10, TimeUnit.SECONDS)).isFalse();
      verify(dao, times(1)).selectEnabledRanges(any());
    } finally {
      finishLoad.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void old_snapshot_is_served_while_another_thread_reloads() throws Exception {
    underTest.isBlocked("org-a", "192.0.2.1", () -> false);
    clock.set(1_000_000L + 30_000L);
    CountDownLatch reloadStarted = new CountDownLatch(1);
    CountDownLatch finishReload = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      reloadStarted.countDown();
      assertThat(finishReload.await(10, TimeUnit.SECONDS)).isTrue();
      return List.of(range("org-a", false, "198.51.100.0/24"));
    });
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      Future<Boolean> leader = executor.submit(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(reloadStarted.await(10, TimeUnit.SECONDS)).isTrue();

      // answered at once from the old snapshot, without waiting for the reload or starting a second one
      assertThat(underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
      verify(dao, times(2)).selectEnabledRanges(any());

      finishReload.countDown();
      assertThat(leader.get(10, TimeUnit.SECONDS)).isTrue();
    } finally {
      finishReload.countDown();
      executor.shutdownNow();
    }
  }

  @Test
  public void old_snapshot_is_served_for_up_to_twice_the_ttl_when_the_reload_fails() {
    underTest.isBlocked("org-a", "192.0.2.1", () -> false);
    when(dao.selectEnabledRanges(any())).thenThrow(new IllegalStateException("db down"));

    clock.set(1_000_000L + 30_000L);
    assertThat(underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", () -> false)).isTrue();
    clock.set(1_000_000L + 59_999L);
    assertThat(underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();

    clock.set(1_000_000L + 60_000L);
    assertThatThrownBy(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isInstanceOf(OrganizationIpAccessUnavailableException.class);
  }

  @Test(timeout = 30_000)
  public void old_snapshot_is_not_served_once_60_seconds_old_while_a_slow_reload_runs() throws Exception {
    OrganizationIpAccess access = access(settings, 50L, OrganizationIpAccess.TAKEOVER_AFTER_MS);
    access.isBlocked("org-a", "192.0.2.1", () -> false);
    CountDownLatch reloadStarted = new CountDownLatch(1);
    CountDownLatch finishReload = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      reloadStarted.countDown();
      assertThat(finishReload.await(10, TimeUnit.SECONDS)).isTrue();
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      // started 5 seconds before the snapshot turns 60 seconds old, so it is not taken over by then
      clock.set(1_000_000L + 55_000L);
      Future<Boolean> leader = executor.submit(() -> access.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(reloadStarted.await(10, TimeUnit.SECONDS)).isTrue();
      clock.set(1_000_000L + 59_999L);
      assertThat(access.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();

      clock.set(1_000_000L + 60_000L);
      assertThatThrownBy(() -> access.isBlocked("org-a", "203.0.113.9", () -> false))
        .isInstanceOf(OrganizationIpAccessUnavailableException.class)
        .hasMessageContaining("Timed out");
      verify(dao, times(2)).selectEnabledRanges(any());

      finishReload.countDown();
      assertThat(leader.get(10, TimeUnit.SECONDS)).isFalse();
    } finally {
      finishReload.countDown();
      executor.shutdownNow();
    }
  }

  @Test
  public void snapshot_that_became_too_old_during_a_slow_failed_reload_is_not_served() {
    underTest.isBlocked("org-a", "192.0.2.1", () -> false);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      clock.set(1_000_000L + 59_000L + 31_000L);
      throw new IllegalStateException("db timed out");
    });

    clock.set(1_000_000L + 59_000L);

    assertThatThrownBy(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isInstanceOf(OrganizationIpAccessUnavailableException.class);
  }

  @Test
  public void failed_load_without_a_snapshot_throws_the_unavailable_exception_with_the_database_error_as_cause() {
    IllegalStateException dbError = new IllegalStateException("db down");
    when(dao.selectEnabledRanges(any())).thenThrow(dbError);

    assertThatThrownBy(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false))
      .isInstanceOf(OrganizationIpAccessUnavailableException.class)
      .hasCause(dbError);
    assertThatThrownBy(() -> underTest.blockedOrganizationUuids("203.0.113.9"))
      .isInstanceOf(OrganizationIpAccessUnavailableException.class)
      .hasCause(dbError);
  }

  @Test
  public void failed_reload_is_logged_at_most_once_a_minute() {
    underTest.isBlocked("org-a", "192.0.2.1", () -> false);
    when(dao.selectEnabledRanges(any())).thenThrow(new IllegalStateException("db down"));
    logTester.clear();

    clock.set(1_000_000L + 30_000L);
    for (int i = 0; i < 20; i++) {
      underTest.isBlocked("org-a", "192.0.2.1", () -> false);
    }

    assertThat(logTester.logs(Level.WARN)).containsExactly(RELOAD_FAILED_LOG);
  }

  @Test(timeout = 30_000)
  public void threads_without_a_snapshot_wait_for_one_load_and_share_its_result() throws Exception {
    CountDownLatch loadStarted = new CountDownLatch(1);
    CountDownLatch finishLoad = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      loadStarted.countDown();
      assertThat(finishLoad.await(10, TimeUnit.SECONDS)).isTrue();
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newFixedThreadPool(3);
    try {
      Future<Boolean> first = executor.submit(() -> underTest.isBlocked("org-a", "192.0.2.1", () -> false));
      assertThat(loadStarted.await(10, TimeUnit.SECONDS)).isTrue();
      Future<Boolean> second = submitWaiter(executor, () -> underTest.isBlocked("org-a", "203.0.113.9", () -> false));
      Future<Boolean> third = submitWaiter(executor, () -> underTest.isBlocked("org-a", "192.0.2.1", () -> false));
      awaitWaiters(2);

      finishLoad.countDown();

      assertThat(first.get(10, TimeUnit.SECONDS)).isTrue();
      assertThat(second.get(10, TimeUnit.SECONDS)).isFalse();
      assertThat(third.get(10, TimeUnit.SECONDS)).isTrue();
      verify(dao, times(1)).selectEnabledRanges(any());
    } finally {
      finishLoad.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void threads_without_a_snapshot_all_fail_when_the_one_load_fails() throws Exception {
    CountDownLatch loadStarted = new CountDownLatch(1);
    CountDownLatch finishLoad = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      loadStarted.countDown();
      assertThat(finishLoad.await(10, TimeUnit.SECONDS)).isTrue();
      throw new IllegalStateException("db down");
    });
    ExecutorService executor = Executors.newFixedThreadPool(2);
    try {
      Future<Boolean> first = executor.submit(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(loadStarted.await(10, TimeUnit.SECONDS)).isTrue();
      Future<Boolean> second = submitWaiter(executor, () -> underTest.isBlocked("org-a", "203.0.113.9", () -> false));
      awaitWaiters(1);

      finishLoad.countDown();

      assertThatThrownBy(() -> first.get(10, TimeUnit.SECONDS))
        .hasCauseInstanceOf(OrganizationIpAccessUnavailableException.class)
        .hasRootCauseMessage("db down");
      assertThatThrownBy(() -> second.get(10, TimeUnit.SECONDS))
        .hasCauseInstanceOf(OrganizationIpAccessUnavailableException.class)
        .hasRootCauseMessage("db down");
      verify(dao, times(1)).selectEnabledRanges(any());
    } finally {
      finishLoad.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void error_during_the_load_releases_the_waiting_threads_at_once_and_does_not_block_the_next_load() throws Exception {
    AtomicInteger calls = new AtomicInteger();
    CountDownLatch loadStarted = new CountDownLatch(1);
    CountDownLatch finishLoad = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      if (calls.incrementAndGet() == 1) {
        loadStarted.countDown();
        assertThat(finishLoad.await(10, TimeUnit.SECONDS)).isTrue();
        throw new AssertionError("out of memory, say");
      }
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newFixedThreadPool(2);
    try {
      Future<Boolean> leader = executor.submit(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(loadStarted.await(10, TimeUnit.SECONDS)).isTrue();
      Future<Boolean> waiter = submitWaiter(executor, () -> underTest.isBlocked("org-a", "203.0.113.9", () -> false));
      awaitWaiters(1);

      finishLoad.countDown();

      assertThatThrownBy(() -> leader.get(10, TimeUnit.SECONDS)).hasRootCauseInstanceOf(AssertionError.class);
      assertThatThrownBy(() -> waiter.get(10, TimeUnit.SECONDS))
        .hasCauseInstanceOf(OrganizationIpAccessUnavailableException.class)
        .hasStackTraceContaining("load was aborted");
      assertThat(underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
      assertThat(calls).hasValue(2);
    } finally {
      finishLoad.countDown();
      executor.shutdownNow();
    }
  }

  @Test
  public void wall_clock_going_back_or_forward_does_not_repeat_the_block_log_line_within_the_minute() {
    OrganizationIpAccess access = productionAccess();
    assertThat(access.shouldLogBlock("org-a", "192.0.2.1")).isTrue();

    wallClock.setNow(WALL_NOW - 3_600_000L);
    assertThat(access.shouldLogBlock("org-a", "192.0.2.1")).isFalse();
    wallClock.setNow(WALL_NOW + 3_600_000L);
    assertThat(access.shouldLogBlock("org-a", "192.0.2.1")).isFalse();
  }

  @Test
  public void wall_clock_going_back_does_not_empty_a_full_tracker() {
    OrganizationIpAccess access = productionAccess();
    for (int i = 0; i <= OrganizationIpAccess.MAX_TRACKED_BLOCKS; i++) {
      access.shouldLogBlock("org-" + i, "192.0.2.1");
    }
    int full = access.trackedBlockCount();

    wallClock.setNow(WALL_NOW - 3_600_000L);

    assertThat(access.shouldLogBlock("new-org", "192.0.2.1")).isFalse();
    assertThat(access.trackedBlockCount()).isEqualTo(full);
  }

  // ---- a load that never returns ----

  @Test(timeout = 30_000)
  public void load_stuck_longer_than_the_takeover_deadline_is_taken_over_by_another_thread() throws Exception {
    AtomicInteger calls = new AtomicInteger();
    CountDownLatch stuckStarted = new CountDownLatch(1);
    CountDownLatch releaseStuck = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      if (calls.incrementAndGet() == 1) {
        stuckStarted.countDown();
        assertThat(releaseStuck.await(10, TimeUnit.SECONDS)).isTrue();
        return List.of(range("org-a", false, "198.51.100.0/24"));
      }
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      Future<Boolean> stuck = executor.submit(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(stuckStarted.await(10, TimeUnit.SECONDS)).isTrue();

      clock.set(1_000_000L + OrganizationIpAccess.TAKEOVER_AFTER_MS);
      assertThat(underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
      verify(dao, times(2)).selectEnabledRanges(any());

      releaseStuck.countDown();
      assertThat(stuck.get(10, TimeUnit.SECONDS)).isTrue();
      // the late answer of the stuck load, which read the list earlier, does not replace the newer one
      assertThat(underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
      verify(dao, times(2)).selectEnabledRanges(any());
    } finally {
      releaseStuck.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void load_past_the_wait_deadline_is_not_taken_over_before_the_takeover_deadline() throws Exception {
    OrganizationIpAccess access = access(settings, 50L, OrganizationIpAccess.TAKEOVER_AFTER_MS);
    AtomicInteger calls = new AtomicInteger();
    CountDownLatch loadStarted = new CountDownLatch(1);
    CountDownLatch finishLoad = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      if (calls.incrementAndGet() == 1) {
        loadStarted.countDown();
        assertThat(finishLoad.await(10, TimeUnit.SECONDS)).isTrue();
      }
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      executor.submit(() -> access.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(loadStarted.await(10, TimeUnit.SECONDS)).isTrue();

      // well past the 3 second wait, so the load would already be taken over if both used one deadline
      clock.set(1_000_000L + OrganizationIpAccess.TAKEOVER_AFTER_MS - 1);
      assertThatThrownBy(() -> access.isBlocked("org-a", "203.0.113.9", () -> false))
        .isInstanceOf(OrganizationIpAccessUnavailableException.class)
        .hasMessageContaining("Timed out");
      verify(dao, times(1)).selectEnabledRanges(any());

      clock.set(1_000_000L + OrganizationIpAccess.TAKEOVER_AFTER_MS);
      assertThat(access.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
      verify(dao, times(2)).selectEnabledRanges(any());
    } finally {
      finishLoad.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void failed_takeover_load_throws_and_never_lets_the_request_in() throws Exception {
    AtomicInteger calls = new AtomicInteger();
    CountDownLatch stuckStarted = new CountDownLatch(1);
    CountDownLatch releaseStuck = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      if (calls.incrementAndGet() == 1) {
        stuckStarted.countDown();
        assertThat(releaseStuck.await(10, TimeUnit.SECONDS)).isTrue();
        return List.of();
      }
      throw new IllegalStateException("db down");
    });
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      executor.submit(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(stuckStarted.await(10, TimeUnit.SECONDS)).isTrue();

      clock.set(1_000_000L + OrganizationIpAccess.TAKEOVER_AFTER_MS);
      assertThatThrownBy(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false))
        .isInstanceOf(OrganizationIpAccessUnavailableException.class)
        .hasRootCauseMessage("db down");
    } finally {
      releaseStuck.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void finishing_the_stuck_load_does_not_release_the_load_that_took_over() throws Exception {
    long deadline = 45_000L;
    OrganizationIpAccess access = access(settings, OrganizationIpAccess.LOAD_WAIT_TIMEOUT_MS, deadline);
    AtomicInteger calls = new AtomicInteger();
    CountDownLatch stuckStarted = new CountDownLatch(1);
    CountDownLatch releaseStuck = new CountDownLatch(1);
    CountDownLatch takeoverStarted = new CountDownLatch(1);
    CountDownLatch releaseTakeover = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      int call = calls.incrementAndGet();
      CountDownLatch started = call == 1 ? stuckStarted : takeoverStarted;
      CountDownLatch release = call == 1 ? releaseStuck : releaseTakeover;
      started.countDown();
      assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newFixedThreadPool(2);
    try {
      Future<Boolean> stuck = executor.submit(() -> access.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(stuckStarted.await(10, TimeUnit.SECONDS)).isTrue();
      clock.set(1_000_000L + deadline);
      executor.submit(() -> access.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(takeoverStarted.await(10, TimeUnit.SECONDS)).isTrue();

      releaseStuck.countDown();
      assertThat(stuck.get(10, TimeUnit.SECONDS)).isFalse();

      // the takeover load is still running: this call serves the old snapshot and starts no third load
      clock.set(1_000_000L + deadline + 1_000L);
      assertThat(access.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
      verify(dao, times(2)).selectEnabledRanges(any());
    } finally {
      releaseStuck.countDown();
      releaseTakeover.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void thread_waiting_on_a_stuck_load_that_then_fails_gets_the_list_of_the_load_that_took_over() throws Exception {
    AtomicInteger calls = new AtomicInteger();
    CountDownLatch stuckStarted = new CountDownLatch(1);
    CountDownLatch releaseStuck = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      if (calls.incrementAndGet() == 1) {
        stuckStarted.countDown();
        assertThat(releaseStuck.await(10, TimeUnit.SECONDS)).isTrue();
        throw new IllegalStateException("db timed out");
      }
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newFixedThreadPool(2);
    try {
      executor.submit(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(stuckStarted.await(10, TimeUnit.SECONDS)).isTrue();
      clock.set(1_000_000L + 1_000L);
      Future<Boolean> waiter = submitWaiter(executor, () -> underTest.isBlocked("org-a", "203.0.113.9", () -> false));
      awaitWaiters(1);

      clock.set(1_000_000L + OrganizationIpAccess.TAKEOVER_AFTER_MS);
      assertThat(underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
      releaseStuck.countDown();

      assertThat(waiter.get(10, TimeUnit.SECONDS)).isFalse();
    } finally {
      releaseStuck.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void thread_whose_wait_on_a_stuck_load_runs_out_gets_the_list_of_the_load_that_took_over() throws Exception {
    long waitMs = 1_000L;
    OrganizationIpAccess access = access(settings, waitMs, OrganizationIpAccess.TAKEOVER_AFTER_MS);
    AtomicInteger calls = new AtomicInteger();
    CountDownLatch stuckStarted = new CountDownLatch(1);
    CountDownLatch releaseStuck = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      if (calls.incrementAndGet() == 1) {
        stuckStarted.countDown();
        assertThat(releaseStuck.await(20, TimeUnit.SECONDS)).isTrue();
        return List.of();
      }
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newFixedThreadPool(2);
    try {
      executor.submit(() -> access.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(stuckStarted.await(10, TimeUnit.SECONDS)).isTrue();
      clock.set(1_000_000L + 100L);
      Future<Boolean> waiter = submitWaiter(executor, () -> access.isBlocked("org-a", "203.0.113.9", () -> false));
      awaitWaiters(1);

      clock.set(1_000_000L + OrganizationIpAccess.TAKEOVER_AFTER_MS);
      assertThat(access.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();

      // the stuck load never finishes: the wait runs out, and the newer list answers
      assertThat(waiter.get(10, TimeUnit.SECONDS)).isFalse();
    } finally {
      releaseStuck.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void stuck_load_that_fails_after_a_newer_load_succeeded_answers_from_the_newer_list() throws Exception {
    AtomicInteger calls = new AtomicInteger();
    CountDownLatch stuckStarted = new CountDownLatch(1);
    CountDownLatch releaseStuck = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      if (calls.incrementAndGet() == 1) {
        stuckStarted.countDown();
        assertThat(releaseStuck.await(10, TimeUnit.SECONDS)).isTrue();
        throw new IllegalStateException("db timed out");
      }
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      Future<Boolean> stuck = executor.submit(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(stuckStarted.await(10, TimeUnit.SECONDS)).isTrue();
      clock.set(1_000_000L + OrganizationIpAccess.TAKEOVER_AFTER_MS);
      assertThat(underTest.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
      logTester.clear();

      releaseStuck.countDown();

      assertThat(stuck.get(10, TimeUnit.SECONDS)).isFalse();
      assertThat(logTester.logs(Level.WARN)).containsExactly(RELOAD_FAILED_LOG);
    } finally {
      releaseStuck.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void no_third_load_is_started_while_two_are_stuck_and_the_caller_is_not_let_in() throws Exception {
    OrganizationIpAccess access = access(settings, 200L, OrganizationIpAccess.TAKEOVER_AFTER_MS);
    AtomicInteger calls = new AtomicInteger();
    List<CountDownLatch> started = List.of(new CountDownLatch(1), new CountDownLatch(1), new CountDownLatch(1));
    List<CountDownLatch> release = List.of(new CountDownLatch(1), new CountDownLatch(1), new CountDownLatch(1));
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      int call = calls.getAndIncrement();
      started.get(call).countDown();
      assertThat(release.get(call).await(20, TimeUnit.SECONDS)).isTrue();
      if (call == 0) {
        throw new IllegalStateException("db timed out");
      }
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newFixedThreadPool(4);
    try {
      Future<Boolean> first = executor.submit(() -> access.isBlocked("org-a", "192.0.2.1", () -> false));
      assertThat(started.get(0).await(10, TimeUnit.SECONDS)).isTrue();
      clock.set(1_000_000L + OrganizationIpAccess.TAKEOVER_AFTER_MS);
      executor.submit(() -> access.isBlocked("org-a", "192.0.2.1", () -> false));
      assertThat(started.get(1).await(10, TimeUnit.SECONDS)).isTrue();

      // the second load is stuck as well, but two are already in the database
      clock.set(1_000_000L + 2 * OrganizationIpAccess.TAKEOVER_AFTER_MS);
      Future<Boolean> third = executor.submit(() -> access.isBlocked("org-a", "192.0.2.1", () -> false));
      assertThatThrownBy(() -> third.get(5, TimeUnit.SECONDS))
        .hasCauseInstanceOf(OrganizationIpAccessUnavailableException.class);
      assertThat(calls).hasValue(2);

      // once the first stuck load ends, a new load may take over from the second
      release.get(0).countDown();
      assertThatThrownBy(() -> first.get(10, TimeUnit.SECONDS))
        .hasCauseInstanceOf(OrganizationIpAccessUnavailableException.class);
      executor.submit(() -> access.isBlocked("org-a", "192.0.2.1", () -> false));
      assertThat(started.get(2).await(10, TimeUnit.SECONDS)).isTrue();
      assertThat(calls).hasValue(3);
    } finally {
      release.forEach(CountDownLatch::countDown);
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void caller_that_starts_a_load_after_another_load_refreshed_the_list_does_not_read_the_database() throws Exception {
    AtomicReference<Thread> pauseOnNextRead = new AtomicReference<>();
    CountDownLatch paused = new CountDownLatch(1);
    CountDownLatch resume = new CountDownLatch(1);
    OrganizationIpAccess access = new OrganizationIpAccess(dbClient, settings, () -> {
      if (pauseOnNextRead.compareAndSet(Thread.currentThread(), null)) {
        paused.countDown();
        assertThat(await(resume)).isTrue();
      }
      return clock.get();
    }, OrganizationIpAccess.LOAD_WAIT_TIMEOUT_MS, OrganizationIpAccess.TAKEOVER_AFTER_MS);
    access.isBlocked("org-a", "192.0.2.1", () -> false);
    when(dao.selectEnabledRanges(any())).thenReturn(
      List.of(range("org-a", false, "198.51.100.0/24")),
      List.of(range("org-a", false, "192.0.2.0/24")));
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      clock.set(1_000_000L + OrganizationIpAccess.SNAPSHOT_TTL_MS);
      // this caller has seen the expired snapshot and stops before deciding to load
      Future<Boolean> late = executor.submit(() -> {
        pauseOnNextRead.set(Thread.currentThread());
        return access.isBlocked("org-a", "198.51.100.5", () -> false);
      });
      assertThat(paused.await(10, TimeUnit.SECONDS)).isTrue();
      assertThat(access.isBlocked("org-a", "198.51.100.5", () -> false)).isFalse();

      resume.countDown();

      assertThat(late.get(10, TimeUnit.SECONDS)).isFalse();
      verify(dao, times(2)).selectEnabledRanges(any());
    } finally {
      resume.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void caller_arriving_while_a_load_finishes_gets_an_answer_without_spinning() throws Exception {
    AtomicLong clockReads = new AtomicLong();
    AtomicReference<Thread> pauseOnNextRead = new AtomicReference<>();
    CountDownLatch finishing = new CountDownLatch(1);
    CountDownLatch finish = new CountDownLatch(1);
    OrganizationIpAccess access = new OrganizationIpAccess(dbClient, settings, () -> {
      clockReads.incrementAndGet();
      if (pauseOnNextRead.compareAndSet(Thread.currentThread(), null)) {
        finishing.countDown();
        assertThat(await(finish)).isTrue();
      }
      return clock.get();
    }, OrganizationIpAccess.LOAD_WAIT_TIMEOUT_MS, OrganizationIpAccess.TAKEOVER_AFTER_MS);
    access.isBlocked("org-a", "192.0.2.1", () -> false);
    AtomicInteger calls = new AtomicInteger();
    CountDownLatch stuckStarted = new CountDownLatch(1);
    CountDownLatch releaseStuck = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      int call = calls.incrementAndGet();
      if (call == 1) {
        stuckStarted.countDown();
        assertThat(releaseStuck.await(20, TimeUnit.SECONDS)).isTrue();
        return List.of();
      }
      if (call == 2) {
        // the load that took over fails, and stops at its next clock reading, on its way out
        pauseOnNextRead.set(Thread.currentThread());
        throw new IllegalStateException("db down");
      }
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newFixedThreadPool(2);
    try {
      clock.set(1_000_000L + OrganizationIpAccess.MAX_STALE_MS);
      executor.submit(() -> access.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(stuckStarted.await(10, TimeUnit.SECONDS)).isTrue();
      clock.addAndGet(OrganizationIpAccess.TAKEOVER_AFTER_MS);
      Future<Boolean> takeover = executor.submit(() -> access.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(finishing.await(10, TimeUnit.SECONDS)).isTrue();

      long readsBefore = clockReads.get();
      assertThatThrownBy(() -> access.isBlocked("org-a", "203.0.113.9", () -> false))
        .isInstanceOf(OrganizationIpAccessUnavailableException.class)
        .hasRootCauseMessage("db down");
      assertThat(clockReads.get() - readsBefore).isLessThanOrEqualTo(3);

      finish.countDown();
      assertThatThrownBy(() -> takeover.get(10, TimeUnit.SECONDS)).hasCauseInstanceOf(OrganizationIpAccessUnavailableException.class);
      // the stuck load still runs, yet the next caller starts a load at once
      readsBefore = clockReads.get();
      assertThat(access.isBlocked("org-a", "203.0.113.9", () -> false)).isFalse();
      assertThat(clockReads.get() - readsBefore).isLessThanOrEqualTo(3);
      assertThat(calls).hasValue(3);
    } finally {
      finish.countDown();
      releaseStuck.countDown();
      executor.shutdownNow();
    }
  }

  // ---- the admin check is only made when it can change the answer ----

  @Test
  public void admin_check_is_not_made_for_an_organization_without_allowlist() {
    AtomicInteger calls = new AtomicInteger();

    assertThat(underTest.isBlocked("org-other", "192.0.2.1", countingAdminCheck(calls, true))).isFalse();
    assertThat(underTest.isBlocked(null, "192.0.2.1", countingAdminCheck(calls, true))).isFalse();

    assertThat(calls).hasValue(0);
  }

  @Test
  public void admin_check_is_not_made_when_the_ip_is_allowed() {
    AtomicInteger calls = new AtomicInteger();

    assertThat(underTest.isBlocked("org-a", "203.0.113.9", countingAdminCheck(calls, false))).isFalse();

    assertThat(calls).hasValue(0);
  }

  @Test
  public void admin_check_is_not_made_when_the_allowlist_applies_to_admins() {
    AtomicInteger calls = new AtomicInteger();

    assertThat(underTest.isBlocked("org-admins", "192.0.2.1", countingAdminCheck(calls, true))).isTrue();

    assertThat(calls).hasValue(0);
  }

  @Test
  public void admin_check_decides_when_the_ip_is_outside_and_admins_are_exempt() {
    AtomicInteger calls = new AtomicInteger();

    assertThat(underTest.isBlocked("org-a", "192.0.2.1", countingAdminCheck(calls, true))).isFalse();
    assertThat(underTest.isBlocked("org-a", "192.0.2.1", countingAdminCheck(calls, false))).isTrue();

    assertThat(calls).hasValue(2);
  }

  @Test
  public void admin_check_is_made_once_per_call() {
    AtomicInteger calls = new AtomicInteger();

    underTest.isBlocked("org-a", null, countingAdminCheck(calls, false));

    assertThat(calls).hasValue(1);
  }

  @Test
  public void failing_admin_check_is_thrown_not_treated_as_allowed() {
    assertThatThrownBy(() -> underTest.isBlocked("org-a", "192.0.2.1", () -> {
      throw new IllegalStateException("role lookup failed");
    })).isInstanceOf(IllegalStateException.class);
  }

  @Test(timeout = 30_000)
  public void thread_that_waits_too_long_for_the_one_load_throws() throws Exception {
    OrganizationIpAccess impatient = access(settings, 50L, OrganizationIpAccess.TAKEOVER_AFTER_MS);
    CountDownLatch loadStarted = new CountDownLatch(1);
    CountDownLatch finishLoad = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      loadStarted.countDown();
      assertThat(finishLoad.await(10, TimeUnit.SECONDS)).isTrue();
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      Future<Boolean> leader = executor.submit(() -> impatient.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(loadStarted.await(10, TimeUnit.SECONDS)).isTrue();

      assertThatThrownBy(() -> impatient.isBlocked("org-a", "203.0.113.9", () -> false))
        .isInstanceOf(OrganizationIpAccessUnavailableException.class)
        .hasMessageContaining("Timed out");

      finishLoad.countDown();
      assertThat(leader.get(10, TimeUnit.SECONDS)).isFalse();
    } finally {
      finishLoad.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void caller_without_a_usable_list_waits_3_seconds_for_the_load_then_throws() throws Exception {
    OrganizationIpAccess access = productionAccess();
    CountDownLatch loadStarted = new CountDownLatch(1);
    CountDownLatch finishLoad = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      loadStarted.countDown();
      assertThat(finishLoad.await(20, TimeUnit.SECONDS)).isTrue();
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      Future<Boolean> leader = executor.submit(() -> access.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(loadStarted.await(10, TimeUnit.SECONDS)).isTrue();

      long start = System.nanoTime();
      assertThatThrownBy(() -> access.isBlocked("org-a", "203.0.113.9", () -> false))
        .isInstanceOf(OrganizationIpAccessUnavailableException.class)
        .hasMessageContaining("Timed out");
      assertThat((System.nanoTime() - start) / 1_000_000L).isBetween(3_000L, 6_000L);
      verify(dao, times(1)).selectEnabledRanges(any());

      finishLoad.countDown();
      assertThat(leader.get(10, TimeUnit.SECONDS)).isFalse();
    } finally {
      finishLoad.countDown();
      executor.shutdownNow();
    }
  }

  @Test(timeout = 30_000)
  public void interrupted_waiter_throws_and_keeps_its_interrupt_flag() throws Exception {
    CountDownLatch loadStarted = new CountDownLatch(1);
    CountDownLatch finishLoad = new CountDownLatch(1);
    when(dao.selectEnabledRanges(any())).thenAnswer(invocation -> {
      loadStarted.countDown();
      assertThat(finishLoad.await(10, TimeUnit.SECONDS)).isTrue();
      return List.of(range("org-a", false, "203.0.113.0/24"));
    });
    ExecutorService executor = Executors.newFixedThreadPool(2);
    try {
      executor.submit(() -> underTest.isBlocked("org-a", "203.0.113.9", () -> false));
      assertThat(loadStarted.await(10, TimeUnit.SECONDS)).isTrue();
      AtomicBoolean interruptFlagKept = new AtomicBoolean();
      Future<Boolean> waiter = submitWaiter(executor, () -> {
        try {
          return underTest.isBlocked("org-a", "203.0.113.9", () -> false);
        } finally {
          interruptFlagKept.set(Thread.interrupted());
        }
      });
      awaitWaiters(1);

      waiters.forEach(Thread::interrupt);

      assertThatThrownBy(() -> waiter.get(10, TimeUnit.SECONDS))
        .hasCauseInstanceOf(OrganizationIpAccessUnavailableException.class)
        .hasRootCauseInstanceOf(InterruptedException.class);
      assertThat(interruptFlagKept).isTrue();
    } finally {
      finishLoad.countDown();
      executor.shutdownNow();
    }
  }

  @Test
  public void full_tracker_is_cleaned_at_most_once_per_interval() {
    for (int i = 0; i <= OrganizationIpAccess.MAX_TRACKED_BLOCKS; i++) {
      underTest.shouldLogBlock("org-" + i, "192.0.2.1");
    }
    int cleanupsBefore = underTest.trackedBlockCleanupCount();

    for (int i = 0; i < 100; i++) {
      assertThat(underTest.shouldLogBlock("flood-" + i, "192.0.2.1")).isFalse();
    }

    assertThat(underTest.trackedBlockCleanupCount() - cleanupsBefore).isEqualTo(1);
    assertThat(underTest.trackedBlockCount()).isEqualTo(OrganizationIpAccess.MAX_TRACKED_BLOCKS + 1);

    clock.set(1_000_000L + OrganizationIpAccess.BLOCK_LOG_CLEANUP_INTERVAL_MS);
    underTest.shouldLogBlock("flood-again", "192.0.2.1");
    assertThat(underTest.trackedBlockCleanupCount() - cleanupsBefore).isEqualTo(2);
  }

  /** Runs {@code call} on {@code executor} as a caller that is expected to wait for a load. */
  private Future<Boolean> submitWaiter(ExecutorService executor, Callable<Boolean> call) {
    return executor.submit(() -> {
      waiters.add(Thread.currentThread());
      return call.call();
    });
  }

  /** A thread waiting for a load is parked with a deadline. */
  private void awaitWaiters(int count) throws InterruptedException {
    long giveUpAt = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
    while (waiters.size() < count || waiters.stream().anyMatch(t -> t.getState() != Thread.State.TIMED_WAITING)) {
      assertThat(System.nanoTime()).as("threads waiting for the load").isLessThan(giveUpAt);
      Thread.sleep(5);
    }
  }

  private static boolean await(CountDownLatch latch) {
    try {
      return latch.await(10, TimeUnit.SECONDS);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      return false;
    }
  }

  private static java.util.function.BooleanSupplier countingAdminCheck(AtomicInteger calls, boolean isAdmin) {
    return () -> {
      calls.incrementAndGet();
      return isAdmin;
    };
  }

  @Test
  public void without_trusted_proxies_an_org_with_an_allowlist_blocks_even_an_address_inside_its_list() {
    OrganizationIpAccess access = untrustedAccess("");

    assertThat(access.isBlocked("org-a", "203.0.113.9", () -> false)).isTrue();
    assertThat(access.isBlocked("org-admins", "198.51.100.7", () -> true)).isTrue();
  }

  @Test
  public void without_trusted_proxies_admins_stay_exempt_where_the_allowlist_does_not_apply_to_them() {
    OrganizationIpAccess access = untrustedAccess(null);

    assertThat(access.isBlocked("org-a", "203.0.113.9", () -> true)).isFalse();
  }

  @Test
  public void without_trusted_proxies_an_org_without_an_allowlist_is_not_blocked_and_nothing_is_logged() {
    OrganizationIpAccess access = untrustedAccess(null);
    logTester.clear();

    assertThat(access.isBlocked("org-other", "192.0.2.1", () -> false)).isFalse();
    assertThat(access.isBlocked(null, "192.0.2.1", () -> false)).isFalse();
    assertThat(logTester.logs(Level.ERROR)).isEmpty();
  }

  @Test
  public void without_trusted_proxies_every_org_with_an_allowlist_is_listed_as_blocked() {
    OrganizationIpAccess access = untrustedAccess("   ");

    assertThat(access.blockedOrganizationUuids("203.0.113.9")).containsExactlyInAnyOrder("org-a", "org-admins", "org-empty");
  }

  @Test
  public void trusted_proxies_count_as_set_only_when_not_blank() {
    assertThat(underTest.isTrustedProxiesSet()).isTrue();
    assertThat(untrustedAccess(null).isTrustedProxiesSet()).isFalse();
    assertThat(untrustedAccess("").isTrustedProxiesSet()).isFalse();
    assertThat(untrustedAccess("   ").isTrustedProxiesSet()).isFalse();
  }

  @Test
  public void internal_ranges_count_as_set_when_a_range_parses() {
    assertThat(underTest.isInternalCidrSet()).isTrue();
    assertThat(accessWithInternal("10.0.0.0/16").isInternalCidrSet()).isTrue();
    assertThat(accessWithInternal(" , 10.0.0.0/16 ,").isInternalCidrSet()).isTrue();
    assertThat(accessWithInternal("fd00::/8").isInternalCidrSet()).isTrue();
  }

  @Test
  public void internal_ranges_count_as_unset_when_missing_blank_or_without_a_valid_range() {
    assertThat(access(properties(TRUSTED_PROXIES, LOAD_BALANCER)).isInternalCidrSet()).isFalse();
    for (String unset : new String[] {"", "   ", ",", " , ,"}) {
      assertThat(accessWithInternal(unset).isInternalCidrSet()).as("'%s'", unset).isFalse();
    }
    for (String invalid : new String[] {"garbage", "10.0.0.1", "10.0.0.0/33", "localhost/8", "fe80::1%eth0/64"}) {
      assertThat(accessWithInternal(invalid).isInternalCidrSet()).as(invalid).isFalse();
    }
  }

  @Test
  public void an_invalid_entry_next_to_a_valid_one_leaves_no_range_in_use_so_it_counts_as_unset() {
    // parseInternalRanges drops the whole list when one entry is bad, so no request is internal
    assertThat(accessWithInternal("10.0.0.0/16,garbage").isInternalCidrSet()).isFalse();
  }

  @Test
  public void internal_ranges_set_does_not_depend_on_trusted_proxies() {
    assertThat(untrustedAccess(null).isInternalCidrSet()).isTrue();
  }

  @Test
  public void without_trusted_proxies_no_address_is_internal() {
    OrganizationIpAccess access = untrustedAccess(null);

    assertThat(access.isInternalServiceAddress("10.0.4.5")).isFalse();
  }

  @Test
  public void without_trusted_proxies_no_allowlist_means_no_block_listed() {
    when(dao.selectEnabledRanges(any())).thenReturn(List.of());
    OrganizationIpAccess access = untrustedAccess(null);
    logTester.clear();

    assertThat(access.blockedOrganizationUuids("192.0.2.1")).isEmpty();
    assertThat(logTester.logs(Level.ERROR)).isEmpty();
  }

  @Test
  public void without_trusted_proxies_the_error_is_logged_once_a_minute() {
    OrganizationIpAccess access = untrustedAccess(null);
    logTester.clear();

    access.isBlocked("org-a", "203.0.113.9", () -> false);
    access.blockedOrganizationUuids("203.0.113.9");
    clock.set(1_000_000L + OrganizationIpAccess.BLOCK_LOG_INTERVAL_MS - 1);
    access.isBlocked("org-a", "203.0.113.9", () -> false);
    assertThat(logTester.logs(Level.ERROR)).filteredOn(l -> l.startsWith(UNTRUSTED_ADDRESS_LOG)).hasSize(1);

    clock.set(1_000_000L + OrganizationIpAccess.BLOCK_LOG_INTERVAL_MS);
    access.isBlocked("org-a", "203.0.113.9", () -> false);
    assertThat(logTester.logs(Level.ERROR)).filteredOn(l -> l.startsWith(UNTRUSTED_ADDRESS_LOG)).hasSize(2);
  }

  @Test
  public void load_count_is_released_when_ending_the_waits_throws_an_error() {
    OrganizationIpAccess access = new OrganizationIpAccess(dbClient, settings, clock::get, 50L, OrganizationIpAccess.TAKEOVER_AFTER_MS) {
      @Override
      <T> CompletableFuture<T> newLoadResult() {
        return new CompletableFuture<>() {
          @Override
          public boolean completeExceptionally(Throwable ex) {
            throw new StackOverflowError("ending the waits");
          }
        };
      }
    };
    when(dao.selectEnabledRanges(any()))
      .thenThrow(new OutOfMemoryError("load"))
      .thenThrow(new OutOfMemoryError("load"))
      .thenReturn(List.of(range("org-a", false, "203.0.113.0/24")));

    for (int i = 0; i < OrganizationIpAccess.MAX_LOADS_IN_FLIGHT; i++) {
      assertThatThrownBy(() -> access.isBlocked("org-a", "192.0.2.1", () -> false)).isInstanceOf(StackOverflowError.class);
    }

    assertThat(access.isBlocked("org-a", "192.0.2.1", () -> false)).isTrue();
    verify(dao, times(3)).selectEnabledRanges(any());
  }

  private void setFeatureFlag(String value) {
    when(dao.selectGlobalPropertyValues(any(), eq(FEATURE_FLAG))).thenReturn(List.of(value));
  }

  private OrganizationIpAccess untrustedAccess(@Nullable String trustedProxies) {
    Properties s = new Properties();
    s.setProperty("sonar.codescan.internalCidr", "10.0.0.0/16");
    if (trustedProxies != null) {
      s.setProperty(TRUSTED_PROXIES, trustedProxies);
    }
    return access(s);
  }

  private OrganizationIpAccess accessWithInternal(String cidrs) {
    Properties s = new Properties();
    s.setProperty("sonar.codescan.internalCidr", cidrs);
    s.setProperty(TRUSTED_PROXIES, LOAD_BALANCER);
    return access(s);
  }

  private static Properties properties(String key, String value) {
    Properties properties = new Properties();
    properties.setProperty(key, value);
    return properties;
  }

  private OrganizationIpAccess access(Properties processProperties) {
    return access(processProperties, OrganizationIpAccess.LOAD_WAIT_TIMEOUT_MS, OrganizationIpAccess.TAKEOVER_AFTER_MS);
  }

  private OrganizationIpAccess access(Properties processProperties, long loadWaitTimeoutMs, long takeoverAfterMs) {
    return new OrganizationIpAccess(dbClient, processProperties, clock::get, loadWaitTimeoutMs, takeoverAfterMs);
  }

  /** Built as in production, so its ages run on the real steady clock and the wall clock is only {@link #wallClock}. */
  private OrganizationIpAccess productionAccess() {
    return new OrganizationIpAccess(dbClient, wallClock, settings);
  }

  /** Runs the action with a logback appender on {@link OrganizationIpAccess}'s logger, which keeps each line's MDC. */
  private static List<ILoggingEvent> captureLog(Runnable action) {
    Logger logger = (Logger) LoggerFactory.getLogger(OrganizationIpAccess.class);
    ListAppender<ILoggingEvent> appender = new ListAppender<>();
    appender.start();
    logger.addAppender(appender);
    try {
      action.run();
    } finally {
      logger.detachAppender(appender);
    }
    return appender.list;
  }

  private static void assertNoLogFieldsLeft() {
    assertThat(MDC.get(OrganizationIpAccess.LOG_FIELD_EVENT)).isNull();
    assertThat(MDC.get(OrganizationIpAccess.LOG_FIELD_ORGANIZATION)).isNull();
    assertThat(MDC.get(OrganizationIpAccess.LOG_FIELD_USER)).isNull();
    assertThat(MDC.get(OrganizationIpAccess.LOG_FIELD_CLIENT_IP)).isNull();
    assertThat(MDC.get(OrganizationIpAccess.LOG_FIELD_RANGE)).isNull();
  }

  private static IpAllowlistRangeDto range(String org, boolean appliesToAdmins, String cidr) {
    return range(org, appliesToAdmins, cidr, false);
  }

  private static IpAllowlistRangeDto range(String org, boolean appliesToAdmins, String cidr, boolean allowsMcp) {
    return new IpAllowlistRangeDto().setOrganizationUuid(org).setAppliesToAdmins(appliesToAdmins).setCidr(cidr).setAllowsMcp(allowsMcp);
  }

  private void stubAnOrgThatAllowsMcp() {
    when(dao.selectEnabledRanges(any())).thenReturn(List.of(
      range("org-a", false, "203.0.113.0/24"),
      range("org-admins", true, "198.51.100.7/32"),
      range("org-empty", false, null),
      range("org-mcp", false, "203.0.113.0/24", true)));
  }
}
