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
package org.sonar.db.issue;

import java.util.Collection;
import java.util.List;
import java.util.Set;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.sonar.api.issue.impact.Severity;
import org.sonar.api.issue.impact.SoftwareQuality;
import org.sonar.api.rules.RuleType;
import org.sonar.db.DbTester;
import org.sonar.db.component.ComponentDto;
import org.sonar.db.rule.RuleDto;
import org.sonar.db.rule.RuleTags;

import static org.assertj.core.api.Assertions.assertThat;
import static org.sonar.api.issue.Issue.RESOLUTION_FALSE_POSITIVE;
import static org.sonar.api.issue.Issue.RESOLUTION_WONT_FIX;
import static org.sonar.api.issue.Issue.STATUS_OPEN;
import static org.sonar.api.issue.Issue.STATUS_RESOLVED;
import static org.sonar.db.component.ComponentTesting.newFileDto;

/**
 * Issues of a rule that carries the {@link RuleTags#PQC_INVENTORY} system tag must not be part of any issue group the
 * live measure refresh reads, whichever statement reads it. The same tag set as a user tag must not exempt the rule.
 */
public class IssueDaoInventoryRulesIT {

  private static final long LEAK_START = 1_500_000_000_000L;
  private static final long[] LEAK_MODES = {LEAK_START, -1L};
  private static final String INVENTORY_SEVERITY = "INFO";

  @Rule
  public DbTester db = DbTester.create();

  private final IssueDao underTest = db.getDbClient().issueDao();

  private ComponentDto project;
  private ComponentDto mixedFile;
  private ComponentDto inventoryOnlyFile;

  @Before
  public void givenIssues() {
    project = db.components().insertPrivateProject().getMainBranchComponent();
    mixedFile = db.components().insertComponent(newFileDto(project));
    inventoryOnlyFile = db.components().insertComponent(newFileDto(project));
    RuleDto normalRule = db.rules().insertIssueRule();
    RuleDto inventoryRule = db.rules().insertIssueRule(r -> r.setSystemTags(Set.of(RuleTags.PQC_INVENTORY)));
    RuleDto userTaggedRule = db.rules().insertIssueRule(r -> r.setTags(Set.of(RuleTags.PQC_INVENTORY)));

    // counted: severity MAJOR / MINOR, effort 10 + 7
    insert(normalRule, mixedFile, null, null, "MAJOR", 10L, SoftwareQuality.MAINTAINABILITY, Severity.HIGH);
    insert(normalRule, mixedFile, STATUS_RESOLVED, RESOLUTION_FALSE_POSITIVE, "MAJOR", 10L,
      SoftwareQuality.MAINTAINABILITY, Severity.HIGH);
    insert(userTaggedRule, mixedFile, null, null, "MINOR", 7L, SoftwareQuality.MAINTAINABILITY, Severity.LOW);

    // not counted: severity INFO, effort 5, impact severity INFO
    insert(inventoryRule, mixedFile, null, null, INVENTORY_SEVERITY, 5L, SoftwareQuality.MAINTAINABILITY, Severity.INFO);
    insert(inventoryRule, mixedFile, null, null, INVENTORY_SEVERITY, 5L, SoftwareQuality.MAINTAINABILITY, Severity.INFO);
    insert(inventoryRule, mixedFile, STATUS_RESOLVED, RESOLUTION_FALSE_POSITIVE, INVENTORY_SEVERITY, 5L,
      SoftwareQuality.MAINTAINABILITY, Severity.INFO);
    insert(inventoryRule, mixedFile, STATUS_RESOLVED, RESOLUTION_WONT_FIX, INVENTORY_SEVERITY, 5L,
      SoftwareQuality.MAINTAINABILITY, Severity.INFO);
    insert(inventoryRule, inventoryOnlyFile, null, null, INVENTORY_SEVERITY, 5L, SoftwareQuality.MAINTAINABILITY,
      Severity.INFO);
  }

  private void insert(RuleDto rule, ComponentDto file, String status, String resolution, String severity, long effort,
    SoftwareQuality quality, Severity impactSeverity) {
    db.issues().insertIssue(rule, project, file, i -> i
      .setStatus(status == null ? STATUS_OPEN : status)
      .setResolution(resolution)
      .setType(RuleType.CODE_SMELL)
      .setSeverity(severity)
      .setEffort(effort)
      .setIssueCreationTime(LEAK_START + 1)
      .replaceAllImpacts(List.of(new ImpactDto(quality, impactSeverity))));
  }

  @Test
  public void issueGroupsLeaveOutInventoryRuleIssues() {
    for (long leak : LEAK_MODES) {
      List<IssueGroupDto> batched = underTest
        .selectIssueGroupsByComponentUuids(db.getSession(), List.of(mixedFile.uuid(), inventoryOnlyFile.uuid()), leak)
        .getOrDefault(mixedFile.uuid(), List.of());
      Collection<IssueGroupDto> perComponent = underTest.selectIssueGroupsByComponent(db.getSession(), mixedFile, leak);

      for (Collection<IssueGroupDto> groups : List.of(batched, perComponent)) {
        assertThat(groups).extracting(IssueGroupDto::getSeverity).doesNotContain(INVENTORY_SEVERITY);
        assertThat(groups.stream().mapToLong(IssueGroupDto::getCount).sum()).isEqualTo(3L);
        assertThat(groups.stream().filter(g -> g.getResolution() == null).mapToLong(IssueGroupDto::getCount).sum())
          .isEqualTo(2L);
        assertThat(groups.stream().filter(g -> g.getResolution() == null).mapToDouble(IssueGroupDto::getEffort).sum())
          .isEqualTo(17.0);
      }
    }
  }

  @Test
  public void issueGroupsOfAComponentWithOnlyInventoryIssuesAreEmpty() {
    for (long leak : LEAK_MODES) {
      assertThat(underTest.selectIssueGroupsByComponentUuids(db.getSession(), List.of(inventoryOnlyFile.uuid()), leak))
        .isEmpty();
      assertThat(underTest.selectIssueGroupsByComponent(db.getSession(), inventoryOnlyFile, leak)).isEmpty();
    }
  }

  @Test
  public void impactGroupsLeaveOutInventoryRuleIssues() {
    for (long leak : LEAK_MODES) {
      List<IssueImpactGroupDto> batched = underTest
        .selectIssueImpactGroupsByComponentUuids(db.getSession(), List.of(mixedFile.uuid(), inventoryOnlyFile.uuid()),
          leak)
        .getOrDefault(mixedFile.uuid(), List.of());
      Collection<IssueImpactGroupDto> perComponent = underTest.selectIssueImpactGroupsByComponent(db.getSession(),
        mixedFile, leak);

      for (Collection<IssueImpactGroupDto> groups : List.of(batched, perComponent)) {
        assertThat(groups).extracting(IssueImpactGroupDto::getSeverity).doesNotContain(Severity.INFO);
        // the two counted open issues; the false-positive one is not an impact row
        assertThat(groups.stream().mapToLong(IssueImpactGroupDto::getCount).sum()).isEqualTo(2L);
      }
    }
  }

  @Test
  public void impactGroupsOfAComponentWithOnlyInventoryIssuesAreEmpty() {
    for (long leak : LEAK_MODES) {
      assertThat(underTest.selectIssueImpactGroupsByComponentUuids(db.getSession(), List.of(inventoryOnlyFile.uuid()),
        leak)).isEmpty();
      assertThat(underTest.selectIssueImpactGroupsByComponent(db.getSession(), inventoryOnlyFile, leak)).isEmpty();
    }
  }

  @Test
  public void impactSeverityGroupsLeaveOutInventoryRuleIssues() {
    for (long leak : LEAK_MODES) {
      List<IssueImpactSeverityGroupDto> batched = underTest
        .selectIssueImpactSeverityGroupsByComponentUuids(db.getSession(),
          List.of(mixedFile.uuid(), inventoryOnlyFile.uuid()), leak)
        .getOrDefault(mixedFile.uuid(), List.of());
      Collection<IssueImpactSeverityGroupDto> perComponent = underTest
        .selectIssueImpactSeverityGroupsByComponent(db.getSession(), mixedFile, leak);

      for (Collection<IssueImpactSeverityGroupDto> groups : List.of(batched, perComponent)) {
        assertThat(groups).extracting(IssueImpactSeverityGroupDto::getSeverity).doesNotContain(Severity.INFO);
        assertThat(groups.stream().mapToLong(IssueImpactSeverityGroupDto::getCount).sum()).isEqualTo(2L);
      }
    }
  }

  @Test
  public void impactSeverityGroupsOfAComponentWithOnlyInventoryIssuesAreEmpty() {
    for (long leak : LEAK_MODES) {
      assertThat(underTest.selectIssueImpactSeverityGroupsByComponentUuids(db.getSession(),
        List.of(inventoryOnlyFile.uuid()), leak)).isEmpty();
      assertThat(underTest.selectIssueImpactSeverityGroupsByComponent(db.getSession(), inventoryOnlyFile, leak))
        .isEmpty();
    }
  }
}
