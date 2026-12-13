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
package org.sonar.server.analytics.ws;

import java.time.LocalDate;
import java.time.ZoneOffset;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.sonar.api.server.ws.WebService;
import org.sonar.api.utils.System2;
import org.sonar.db.DbTester;
import org.sonar.db.component.ComponentDto;
import org.sonar.db.component.ProjectData;
import org.sonar.db.organization.OrganizationDto;
import org.sonar.db.rule.RuleDto;
import org.sonar.server.exceptions.BadRequestException;
import org.sonar.server.exceptions.ForbiddenException;
import org.sonar.server.exceptions.NotFoundException;
import org.sonar.server.user.UserSession;
import org.sonar.server.ws.TestRequest;
import org.sonar.server.ws.WsActionTester;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.sonar.db.permission.OrganizationPermission.ADMINISTER;
import static org.sonar.test.JsonAssert.assertJson;

class CustomRulesActionIT {

  private static final long NOW = day("2026-10-14") + 12 * 3_600_000L;

  @RegisterExtension
  public final DbTester db = DbTester.create();

  private final UserSession userSession = mock(UserSession.class);
  private final System2 system2 = mock(System2.class);
  private final AnalyticsWsTesting testing = new AnalyticsWsTesting(db);
  private final WsActionTester ws = new WsActionTester(new CustomRulesAction(db.getDbClient(),
    new AnalyticsWsSupport(db.getDbClient(), userSession), system2));

  private OrganizationDto organization;
  private ProjectData project;
  private ComponentDto file;
  private RuleDto template;

  @BeforeEach
  void setUp() {
    testing.enableAnalytics();
    when(system2.now()).thenReturn(NOW);
    organization = testing.insertOrganization("analytics-org");
    project = testing.insertProject(organization);
    file = db.components().insertFile(project.getMainBranchDto());
    template = db.rules().insertIssueRule(r -> r.setIsTemplate(true));
  }

  @Test
  void definition() {
    WebService.Action def = ws.getDef();

    assertThat(def.key()).isEqualTo("custom_rules");
    assertThat(def.isInternal()).isTrue();
    assertThat(def.responseExampleAsString()).isNotEmpty();
    assertThat(def.params()).extracting(WebService.Param::key).containsOnly("organization", "project", "from", "to", "timeZone", "interval", "include");
    assertThat(def.param("from").isRequired()).isFalse();
    assertThat(def.param("include").defaultValue()).isEqualTo("counts,timeline");
  }

  @Test
  void count_findings_of_custom_rules() {
    RuleDto noisy = customRule("Noisy", null);
    issue(noisy, "MAJOR", null, "2026-10-12", null);
    issue(noisy, "BLOCKER", null, "2026-10-13", null);
    issue(noisy, "MAJOR", "FALSE-POSITIVE", "2026-09-01", null);
    issue(noisy, "MAJOR", "FIXED", "2026-09-01", "2026-10-14");
    RuleDto quiet = customRule("Quiet", organization.getUuid());
    // not custom, and custom rule of another organization without findings here
    RuleDto standard = db.rules().insertIssueRule();
    issue(standard, "MAJOR", null, "2026-10-12", null);
    customRule("Foreign", testing.insertOrganization("analytics-other-org").getUuid());

    String json = call().execute().getInput();

    assertJson(json).withStrictArrayOrder().isSimilarTo("""
      {
        "rules": [
          {
            "key": "%s", "name": "Noisy", "template": "%s",
            "issues": {"total": 4, "open": 2, "accepted": 0, "falsePositive": 1, "fixed": 1, "openBySeverity": {"BLOCKER": 1, "MAJOR": 1}},
            "dismissalRate": 0.25,
            "introduced": 2, "closed": 1,
            "timeline": [
              {"date": "2026-10-12", "introduced": 1, "closed": 0},
              {"date": "2026-10-13", "introduced": 1, "closed": 0},
              {"date": "2026-10-14", "introduced": 0, "closed": 1}
            ]
          },
          {"name": "Quiet", "issues": {"total": 0, "open": 0}, "introduced": 0}
        ]
      }
      """.formatted(noisy.getKey().toString(), template.getKey().toString()));
    assertThat(json).doesNotContain("Foreign", standard.getKey().toString());
  }

  @Test
  void count_findings_without_a_period() {
    RuleDto noisy = customRule("Noisy", null);
    issue(noisy, "MAJOR", null, "2026-10-12", null);
    issue(noisy, "MAJOR", "FALSE-POSITIVE", "2026-09-01", null);

    String json = ws.newRequest()
      .setParam("organization", organization.getKey())
      .setParam("include", "counts")
      .execute().getInput();

    assertJson(json).isSimilarTo("""
      {"rules": [{"name": "Noisy", "issues": {"total": 2, "open": 1, "falsePositive": 1}, "dismissalRate": 0.5}]}
      """);
    assertThat(json).doesNotContain("timeline", "period", "introduced");
  }

  @Test
  void trend_findings_without_counting_them() {
    RuleDto noisy = customRule("Noisy", null);
    issue(noisy, "MAJOR", null, "2026-10-12", null);
    // a shared rule with no finding in the period is left out, as in the counts it would only be listed with findings
    RuleDto old = customRule("Old", null);
    issue(old, "MAJOR", null, "2026-09-01", null);
    customRule("Quiet", organization.getUuid());

    String json = call().setParam("include", "timeline").execute().getInput();

    assertJson(json).isSimilarTo("""
      {
        "period": {"from": "2026-10-12", "to": "2026-10-14", "interval": "day"},
        "rules": [
          {"name": "Noisy", "introduced": 1, "closed": 0, "timeline": [{"date": "2026-10-12", "introduced": 1}, {}, {}]},
          {"name": "Quiet", "introduced": 0}
        ]
      }
      """);
    assertThat(json).doesNotContain("\"issues\"", "Old");
  }

  @Test
  void fail_when_nothing_is_asked_for() {
    TestRequest request = ws.newRequest()
      .setParam("organization", organization.getKey())
      .setParam("include", "");

    assertThatThrownBy(request::execute).isInstanceOf(BadRequestException.class).hasMessageContaining("include");
  }

  @Test
  void fail_when_the_timeline_is_asked_without_a_period() {
    TestRequest request = ws.newRequest()
      .setParam("organization", organization.getKey())
      .setParam("include", "timeline");

    assertThatThrownBy(request::execute).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("from");
  }

  @Test
  void return_no_rule_when_the_organization_has_no_custom_rule() {
    issue(db.rules().insertIssueRule(), "MAJOR", null, "2026-10-12", null);

    assertJson(call().execute().getInput()).isSimilarTo("""
      {"rules": []}
      """);
  }

  @Test
  void filter_by_project() {
    RuleDto noisy = customRule("Noisy", organization.getUuid());
    issue(noisy, "MAJOR", null, "2026-10-12", null);
    ProjectData sibling = testing.insertProject(organization);
    ComponentDto siblingFile = db.components().insertFile(sibling.getMainBranchDto());
    db.issues().insert(noisy, sibling.getMainBranchDto(), siblingFile, i -> i.setType(1).setSeverity("BLOCKER").setResolution(null)
      .setStatus("OPEN").setIssueCreationTime(day("2026-10-13") + 3_600_000L));

    assertJson(call().execute().getInput()).isSimilarTo("""
      {"rules": [{"name": "Noisy", "issues": {"total": 2, "open": 2}, "introduced": 2}]}
      """);
    assertJson(call().setParam("project", project.projectKey()).execute().getInput()).isSimilarTo("""
      {
        "rules": [{
          "name": "Noisy",
          "issues": {"total": 1, "open": 1, "openBySeverity": {"MAJOR": 1}},
          "introduced": 1,
          "timeline": [
            {"date": "2026-10-12", "introduced": 1},
            {"date": "2026-10-13", "introduced": 0},
            {"date": "2026-10-14", "introduced": 0}
          ]
        }]
      }
      """);
  }

  @Test
  void fail_when_project_is_of_another_organization() {
    ProjectData other = testing.insertProject(testing.insertOrganization("analytics-other-org"));
    TestRequest request = call().setParam("project", other.projectKey());

    assertThatThrownBy(request::execute)
      .isInstanceOf(NotFoundException.class)
      .hasMessage("Project '" + other.projectKey() + "' not found");
  }

  @Test
  void fail_when_not_organization_administrator() {
    doThrow(new ForbiddenException("Insufficient privileges")).when(userSession).checkPermission(eq(ADMINISTER), any(OrganizationDto.class));
    TestRequest request = call();

    assertThatThrownBy(request::execute).isInstanceOf(ForbiddenException.class);
  }

  private TestRequest call() {
    return ws.newRequest()
      .setParam("organization", organization.getKey())
      .setParam("from", "2026-10-12")
      .setParam("to", "2026-10-14")
      .setParam("timeZone", "Z")
      .setParam("interval", "day");
  }

  private RuleDto customRule(String name, String organizationUuid) {
    return db.rules().insertIssueRule(r -> r.setName(name).setTemplateUuid(template.getUuid()).setOrganizationUuid(organizationUuid));
  }

  private void issue(RuleDto rule, String severity, String resolution, String createdOn, String closedOn) {
    db.issues().insert(rule, project.getMainBranchDto(), file, i -> i.setType(1).setSeverity(severity).setResolution(resolution)
      .setStatus(resolution == null ? "OPEN" : "CLOSED")
      .setIssueCreationTime(day(createdOn) + 3_600_000L)
      .setIssueCloseTime(closedOn == null ? null : day(closedOn) + 3_600_000L));
  }

  private static long day(String day) {
    return LocalDate.parse(day).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
  }
}
