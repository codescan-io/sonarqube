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
import org.sonar.db.component.BranchDto;
import org.sonar.db.component.BranchType;
import org.sonar.db.component.ProjectData;
import org.sonar.db.component.SnapshotDto;
import org.sonar.db.metric.MetricDto;
import org.sonar.db.organization.OrganizationDto;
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

class QualityTrendActionIT {

  private static final long NOW = day("2026-10-14") + 12 * 3_600_000L;

  @RegisterExtension
  public final DbTester db = DbTester.create();

  private final UserSession userSession = mock(UserSession.class);
  private final System2 system2 = mock(System2.class);
  private final AnalyticsWsTesting testing = new AnalyticsWsTesting(db);
  private final WsActionTester ws = new WsActionTester(
    new QualityTrendAction(db.getDbClient(), new AnalyticsWsSupport(db.getDbClient(), userSession), system2));

  private OrganizationDto organization;
  private MetricDto alertStatus;
  private MetricDto violations;

  @BeforeEach
  void setUp() {
    testing.enableAnalytics();
    when(system2.now()).thenReturn(NOW);
    organization = testing.insertOrganization("analytics-org");
    alertStatus = db.measures().insertMetric(m -> m.setKey("alert_status").setValueType("LEVEL"));
    violations = db.measures().insertMetric(m -> m.setKey("violations").setValueType("INT"));
  }

  @Test
  void definition() {
    WebService.Action def = ws.getDef();

    assertThat(def.key()).isEqualTo("quality_trend");
    assertThat(def.isInternal()).isTrue();
    assertThat(def.responseExampleAsString()).isNotEmpty();
    assertThat(def.params()).extracting(WebService.Param::key).containsOnly("organization", "project", "from", "to", "timeZone", "interval");
  }

  @Test
  void state_of_main_branches_at_the_end_of_every_bucket() {
    ProjectData improving = testing.insertProject(organization);
    analysis(improving.getMainBranchDto(), "2026-10-01", "ERROR", 30);
    analysis(improving.getMainBranchDto(), "2026-10-13", "OK", 12);
    ProjectData steady = testing.insertProject(organization);
    analysis(steady.getMainBranchDto(), "2026-10-12", "OK", 5);
    // ignored: other branches, other organizations
    BranchDto branch = db.components().insertProjectBranch(steady.getProjectDto(), b -> b.setBranchType(BranchType.BRANCH).setKey("feature"));
    analysis(branch, "2026-10-13", "ERROR", 999);
    ProjectData other = testing.insertProject(testing.insertOrganization("analytics-other-org"));
    analysis(other.getMainBranchDto(), "2026-10-13", "ERROR", 999);

    String json = call().execute().getInput();

    assertJson(json).withStrictArrayOrder().isSimilarTo("""
      {
        "period": {"from": "2026-10-12", "to": "2026-10-14", "interval": "day"},
        "timeline": [
          {"date": "2026-10-12", "projects": 2, "passed": 1, "failed": 1, "openIssues": 35},
          {"date": "2026-10-13", "projects": 2, "passed": 2, "failed": 0, "openIssues": 17},
          {"date": "2026-10-14", "projects": 2, "passed": 2, "failed": 0, "openIssues": 17}
        ]
      }
      """);
  }

  @Test
  void before_the_period_each_metric_takes_its_latest_value_even_from_an_older_analysis() {
    ProjectData project = testing.insertProject(organization);
    analysis(project.getMainBranchDto(), "2026-10-01", "ERROR", 30);
    // the last analysis before the period saved no quality gate status: the one of the analysis before still holds
    long date = day("2026-10-05") + 3_600_000L;
    SnapshotDto withoutGate = db.components().insertSnapshot(project.getMainBranchDto(),
      s -> s.setCreatedAt(date).setAnalysisDate(date).setStatus("P"));
    db.measures().insertProjectMeasure(project.getMainBranchDto(), withoutGate, violations, m -> m.setValue(20d));

    String json = call().execute().getInput();

    assertJson(json).withStrictArrayOrder().isSimilarTo("""
      {
        "timeline": [
          {"date": "2026-10-12", "projects": 1, "passed": 0, "failed": 1, "openIssues": 20},
          {"date": "2026-10-13", "projects": 1, "passed": 0, "failed": 1, "openIssues": 20},
          {"date": "2026-10-14", "projects": 1, "passed": 0, "failed": 1, "openIssues": 20}
        ]
      }
      """);
  }

  @Test
  void a_metric_missing_from_the_latest_analysis_is_found_even_when_another_branch_repeats_rows() {
    // two analyses at the same time: their rows repeat, and must not hide the metric another branch misses
    ProjectData twice = testing.insertProject(organization);
    analysis(twice.getMainBranchDto(), "2026-10-03", "OK", 5);
    analysis(twice.getMainBranchDto(), "2026-10-03", "OK", 5);
    ProjectData missing = testing.insertProject(organization);
    analysis(missing.getMainBranchDto(), "2026-10-01", "ERROR", 30);
    long date = day("2026-10-05") + 3_600_000L;
    SnapshotDto withoutGate = db.components().insertSnapshot(missing.getMainBranchDto(),
      s -> s.setCreatedAt(date).setAnalysisDate(date).setStatus("P"));
    db.measures().insertProjectMeasure(missing.getMainBranchDto(), withoutGate, violations, m -> m.setValue(20d));

    assertJson(call().execute().getInput()).isSimilarTo("""
      {"timeline": [{"date": "2026-10-12", "projects": 2, "passed": 1, "failed": 1, "openIssues": 25}, {}, {}]}
      """);
  }

  @Test
  void a_project_not_analyzed_for_years_still_counts() {
    ProjectData stale = testing.insertProject(organization);
    analysis(stale.getMainBranchDto(), "2024-03-01", "ERROR", 40);

    String json = call().execute().getInput();

    assertJson(json).withStrictArrayOrder().isSimilarTo("""
      {
        "timeline": [
          {"date": "2026-10-12", "projects": 1, "passed": 0, "failed": 1, "openIssues": 40},
          {"date": "2026-10-13", "projects": 1, "passed": 0, "failed": 1, "openIssues": 40},
          {"date": "2026-10-14", "projects": 1, "passed": 0, "failed": 1, "openIssues": 40}
        ]
      }
      """);
  }

  @Test
  void add_up_the_state_of_main_branches_read_a_few_at_a_time() {
    // more main branches than one query reads before the period: every one of them starts it
    for (int i = 0; i < 55; i++) {
      ProjectData project = testing.insertProject(organization);
      analysis(project.getMainBranchDto(), "2026-09-0" + (1 + i % 9), i < 5 ? "ERROR" : "OK", 2);
      if (i == 0) {
        analysis(project.getMainBranchDto(), "2026-10-13", "OK", 1);
      }
    }

    assertJson(call().execute().getInput()).withStrictArrayOrder().isSimilarTo("""
      {
        "timeline": [
          {"date": "2026-10-12", "projects": 55, "passed": 50, "failed": 5, "openIssues": 110},
          {"date": "2026-10-13", "projects": 55, "passed": 51, "failed": 4, "openIssues": 109},
          {"date": "2026-10-14", "projects": 55, "passed": 51, "failed": 4, "openIssues": 109}
        ]
      }
      """);
  }

  @Test
  void filter_by_project() {
    ProjectData improving = testing.insertProject(organization);
    analysis(improving.getMainBranchDto(), "2026-10-01", "ERROR", 30);
    analysis(improving.getMainBranchDto(), "2026-10-13", "OK", 12);
    ProjectData steady = testing.insertProject(organization);
    analysis(steady.getMainBranchDto(), "2026-10-12", "OK", 5);

    String json = call().setParam("project", improving.projectKey()).execute().getInput();

    assertJson(json).withStrictArrayOrder().isSimilarTo("""
      {
        "timeline": [
          {"date": "2026-10-12", "projects": 1, "passed": 0, "failed": 1, "openIssues": 30},
          {"date": "2026-10-13", "projects": 1, "passed": 1, "failed": 0, "openIssues": 12},
          {"date": "2026-10-14", "projects": 1, "passed": 1, "failed": 0, "openIssues": 12}
        ]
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

  private void analysis(BranchDto branch, String day, String gate, double issues) {
    long date = day(day) + 3_600_000L;
    SnapshotDto snapshot = db.components().insertSnapshot(branch, s -> s.setCreatedAt(date).setAnalysisDate(date).setStatus("P"));
    db.measures().insertProjectMeasure(branch, snapshot, alertStatus, m -> m.setValue(null).setData(gate));
    db.measures().insertProjectMeasure(branch, snapshot, violations, m -> m.setValue(issues));
  }

  private static long day(String day) {
    return LocalDate.parse(day).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
  }
}
