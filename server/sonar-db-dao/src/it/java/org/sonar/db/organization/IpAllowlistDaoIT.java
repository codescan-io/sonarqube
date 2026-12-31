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
package org.sonar.db.organization;

import java.util.UUID;
import javax.annotation.Nullable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.sonar.api.utils.System2;
import org.sonar.db.DbTester;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.groups.Tuple.tuple;

class IpAllowlistDaoIT {

  @RegisterExtension
  private final DbTester db = DbTester.create(System2.INSTANCE);

  private final IpAllowlistDao underTest = new IpAllowlistDao();

  @Test
  void selectEnabledRanges_returns_ranges_of_enabled_orgs_only() {
    insertOrg("org-on", true, false);
    insertOrg("org-admins", true, true);
    insertOrg("org-off", false, false);
    insertRange("org-on", "203.0.113.0/24");
    insertRange("org-on", "2001:db8::/32");
    insertRange("org-admins", "198.51.100.7/32");
    insertRange("org-off", "192.0.2.0/24");

    assertThat(underTest.selectEnabledRanges(db.getSession()))
      .extracting(IpAllowlistRangeDto::getOrganizationUuid, IpAllowlistRangeDto::isAppliesToAdmins, IpAllowlistRangeDto::getCidr)
      .containsExactlyInAnyOrder(
        tuple("org-on", false, "203.0.113.0/24"),
        tuple("org-on", false, "2001:db8::/32"),
        tuple("org-admins", true, "198.51.100.7/32"));
  }

  @Test
  void selectEnabledRanges_returns_the_organization_key_and_range_uuid_for_logging() {
    db.executeInsert("organizations",
      "uuid", "org-uuid-1", "kee", "acme", "name", "acme", "default_quality_gate_uuid", "qg",
      "new_project_private", false, "subscription", "FREE", "created_at", 1L, "updated_at", 1L,
      "ip_allowlist_enabled", true);
    insertRange("org-uuid-1", "203.0.113.0/24");

    assertThat(underTest.selectEnabledRanges(db.getSession()))
      .extracting(IpAllowlistRangeDto::getOrganizationKey, IpAllowlistRangeDto::getRangeUuid)
      .containsExactly(tuple("acme", "org-uuid-1203.0.113.0/24"));
  }

  @Test
  void selectEnabledRanges_returns_the_mcp_choice() {
    insertOrg("org-mcp", true, false, true);
    insertRange("org-mcp", "203.0.113.0/24");
    insertOrg("org-nomcp", true, false, false);
    insertRange("org-nomcp", "198.51.100.0/24");

    assertThat(underTest.selectEnabledRanges(db.getSession()))
      .extracting(IpAllowlistRangeDto::getOrganizationUuid, IpAllowlistRangeDto::isAllowsMcp)
      .containsExactlyInAnyOrder(tuple("org-mcp", true), tuple("org-nomcp", false));
  }

  @Test
  void selectEnabledRanges_reports_mcp_as_refused_when_the_choice_was_never_made() {
    db.executeInsert("organizations",
      "uuid", "org-d", "kee", "org-d", "name", "org-d", "default_quality_gate_uuid", "qg",
      "new_project_private", false, "subscription", "FREE", "created_at", 1L, "updated_at", 1L,
      "ip_allowlist_enabled", true);
    insertRange("org-d", "203.0.113.0/24");

    assertThat(underTest.selectEnabledRanges(db.getSession()))
      .extracting(IpAllowlistRangeDto::getOrganizationUuid, IpAllowlistRangeDto::isAllowsMcp)
      .containsExactly(tuple("org-d", false));
  }

  @Test
  void selectEnabledRanges_has_a_statement_timeout_so_a_stuck_read_gives_up() {
    Integer timeoutSeconds = db.getSession().getConfiguration()
      .getMappedStatement("org.sonar.db.organization.IpAllowlistMapper.selectEnabledRanges").getTimeout();

    assertThat(timeoutSeconds).isEqualTo(5);
  }

  @Test
  void selectEnabledRanges_returns_enabled_org_without_ranges_with_null_cidr() {
    insertOrg("org-empty", true, false);

    assertThat(underTest.selectEnabledRanges(db.getSession()))
      .extracting(IpAllowlistRangeDto::getOrganizationUuid, IpAllowlistRangeDto::getCidr)
      .containsExactly(tuple("org-empty", null));
  }

  @Test
  void selectEnabledRanges_returns_nothing_when_no_org_has_the_allowlist_on() {
    insertOrg("org-off", false, false);
    insertRange("org-off", "192.0.2.0/24");

    assertThat(underTest.selectEnabledRanges(db.getSession())).isEmpty();
  }

  @Test
  void selectGlobalPropertyValues_returns_the_global_value_only() {
    insertProperty("codescan.cloud.ipAllowlist.enabled", null, null, "true");
    insertProperty("codescan.cloud.ipAllowlist.enabled", "project-1", null, "false");
    insertProperty("codescan.cloud.ipAllowlist.enabled", null, "user-1", "false");
    insertProperty("other.key", null, null, "false");

    assertThat(underTest.selectGlobalPropertyValues(db.getSession(), "codescan.cloud.ipAllowlist.enabled")).containsExactly("true");
  }

  @Test
  void selectGlobalPropertyValues_returns_nothing_when_the_property_is_not_set() {
    insertProperty("codescan.cloud.ipAllowlist.enabled", "project-1", null, "true");

    assertThat(underTest.selectGlobalPropertyValues(db.getSession(), "codescan.cloud.ipAllowlist.enabled")).isEmpty();
  }

  @Test
  void selectGlobalPropertyValues_has_a_statement_timeout_so_a_stuck_read_gives_up() {
    Integer timeoutSeconds = db.getSession().getConfiguration()
      .getMappedStatement("org.sonar.db.organization.IpAllowlistMapper.selectGlobalPropertyValues").getTimeout();

    assertThat(timeoutSeconds).isEqualTo(5);
  }

  @Test
  void selectCidrsByOrganizationUuid_returns_only_that_org() {
    insertOrg("org-a", true, false);
    insertOrg("org-b", true, false);
    insertRange("org-a", "203.0.113.0/24");
    insertRange("org-b", "192.0.2.0/24");

    assertThat(underTest.selectCidrsByOrganizationUuid(db.getSession(), "org-a")).containsExactly("203.0.113.0/24");
  }

  @Test
  void organization_dto_exposes_allowlist_flags() {
    insertOrg("org-on", true, true);

    OrganizationDto org = db.getDbClient().organizationDao().selectByUuid(db.getSession(), "org-on").orElseThrow();

    assertThat(org.isIpAllowlistEnabled()).isTrue();
    assertThat(org.isIpAllowlistAppliesToAdmins()).isTrue();
  }

  @Test
  void organization_dto_flags_default_to_false() {
    db.executeInsert("organizations",
      "uuid", "org-plain", "kee", "org-plain", "name", "org-plain", "default_quality_gate_uuid", "qg",
      "new_project_private", false, "subscription", "FREE", "created_at", 1L, "updated_at", 1L);

    OrganizationDto org = db.getDbClient().organizationDao().selectByUuid(db.getSession(), "org-plain").orElseThrow();

    assertThat(org.isIpAllowlistEnabled()).isFalse();
    assertThat(org.isIpAllowlistAppliesToAdmins()).isFalse();
  }

  @Test
  void organization_members_table_has_the_type_column_the_mapper_reads() {
    db.executeInsert("organization_members", "organization_uuid", "org-a", "user_uuid", "user-1", "type", "STANDARD");

    assertThat(db.getDbClient().organizationMemberDao().selectOrganizationUuidsByUserUuidAndType(db.getSession(), "user-1", "STANDARD"))
      .containsExactly("org-a");
  }

  private void insertOrg(String uuid, boolean enabled, boolean appliesToAdmins) {
    insertOrg(uuid, enabled, appliesToAdmins, false);
  }

  private void insertOrg(String uuid, boolean enabled, boolean appliesToAdmins, boolean allowsMcp) {
    db.executeInsert("organizations",
      "uuid", uuid, "kee", uuid, "name", uuid, "default_quality_gate_uuid", "qg",
      "new_project_private", false, "subscription", "FREE", "created_at", 1L, "updated_at", 1L,
      "ip_allowlist_enabled", enabled, "ip_allowlist_applies_to_admins", appliesToAdmins, "ip_allowlist_allows_mcp", allowsMcp);
  }

  private void insertProperty(String key, @Nullable String entityUuid, @Nullable String userUuid, String value) {
    db.executeInsert("properties",
      "uuid", UUID.randomUUID().toString(), "prop_key", key, "entity_uuid", entityUuid, "user_uuid", userUuid,
      "is_empty", false, "text_value", value, "created_at", 1L);
  }

  private void insertRange(String orgUuid, String cidr) {
    db.executeInsert("cs_ip_allowlist_range",
      "uuid", orgUuid + cidr, "organization_uuid", orgUuid, "cidr", cidr, "description", "test range", "created_at", 1L);
  }
}
