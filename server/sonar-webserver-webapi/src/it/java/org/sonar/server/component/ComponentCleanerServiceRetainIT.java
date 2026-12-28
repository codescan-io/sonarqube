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
package org.sonar.server.component;

import java.util.List;
import org.junit.Rule;
import org.junit.Test;
import org.sonar.api.testfixtures.log.LogTester;
import org.sonar.api.utils.System2;
import org.sonar.db.DbTester;
import org.sonar.db.organization.OrganizationDto;
import org.sonar.db.project.ProjectDto;
import org.sonar.server.es.TestIndexers;

import static org.assertj.core.api.Assertions.assertThat;

/** The usage log line of the retained Fixed issues a project delete drops. See CSN-466. */
public class ComponentCleanerServiceRetainIT {

  @Rule
  public final DbTester db = DbTester.create(System2.INSTANCE);
  @Rule
  public final LogTester logTester = new LogTester();

  private final ComponentCleanerService underTest = new ComponentCleanerService(db.getDbClient(), new TestIndexers());
  private final OrganizationDto organization = new OrganizationDto().setUuid("org-1").setKey("key-org-1");

  @Test
  public void deleteEntity_logsTheRetainedIssuesAndBranchesItDrops() {
    ProjectDto project = db.components().insertPrivateProject().getProjectDto();
    retainedBranch("live-branch", project.getUuid());
    retainedBranch("deleted-branch", project.getUuid());
    retainedIssue("live-branch", "ISSUE-1");
    retainedIssue("deleted-branch", "ISSUE-2");
    retainedIssue("deleted-branch", "ISSUE-3");

    underTest.deleteEntity(db.getSession(), project, organization, "login-1");

    assertThat(db.countRowsOfTable("cs_issue_track_for_retain")).isZero();
    assertThat(db.countRowsOfTable("cs_retain_details")).isZero();
    assertThat(retainFixedLines()).containsExactly("RETAIN_FIXED_PROJECT_DELETED: retained issues of a deleted project "
      + "dropped, organization=key-org-1, project=" + project.getUuid() + ", branches=2, issues=3");
  }

  @Test
  public void deleteEntity_logsNothing_whenTheProjectHasNoRetainedIssues() {
    ProjectDto project = db.components().insertPrivateProject().getProjectDto();

    underTest.deleteEntity(db.getSession(), project, organization, "login-1");

    assertThat(retainFixedLines()).isEmpty();
  }

  @Test
  public void deleteEntity_dropsNothingOfAnotherProject() {
    ProjectDto project = db.components().insertPrivateProject().getProjectDto();
    retainedBranch("other-branch", "other-project");
    retainedIssue("other-branch", "ISSUE-1");

    underTest.deleteEntity(db.getSession(), project, organization, "login-1");

    assertThat(db.countRowsOfTable("cs_issue_track_for_retain")).isOne();
    assertThat(retainFixedLines()).isEmpty();
  }

  private void retainedBranch(String branchUuid, String projectUuid) {
    db.executeInsert("cs_retain_details", "branch_uuid", branchUuid, "project_uuid", projectUuid, "branch_key", branchUuid,
      "branch_type", "BRANCH");
  }

  private void retainedIssue(String branchUuid, String issueKey) {
    db.executeInsert("cs_issue_track_for_retain", "branch_uuid", branchUuid, "issue_kee", issueKey, "retained_status", "FIXED",
      "rule_uuid", "rule-1", "component_key", "project-1:src/Foo.cls", "status_changed_at", 1L);
  }

  private List<String> retainFixedLines() {
    return logTester.logs().stream().filter(line -> line.startsWith("RETAIN_FIXED_")).toList();
  }
}
