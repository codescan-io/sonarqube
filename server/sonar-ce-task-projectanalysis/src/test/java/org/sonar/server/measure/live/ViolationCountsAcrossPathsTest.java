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
package org.sonar.server.measure.live;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.annotation.Nullable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.sonar.api.issue.impact.Severity;
import org.sonar.api.issue.impact.SoftwareQuality;
import org.sonar.api.measures.CoreMetrics;
import org.sonar.api.rule.RuleKey;
import org.sonar.api.rules.RuleType;
import org.sonar.api.utils.System2;
import org.sonar.ce.task.projectanalysis.analysis.AnalysisMetadataHolderRule;
import org.sonar.ce.task.projectanalysis.component.Component;
import org.sonar.ce.task.projectanalysis.component.ReportComponent;
import org.sonar.ce.task.projectanalysis.component.TreeRootHolderRule;
import org.sonar.ce.task.projectanalysis.issue.AdHocRuleCreator;
import org.sonar.ce.task.projectanalysis.issue.NewIssueClassifier;
import org.sonar.ce.task.projectanalysis.issue.RuleRepositoryImpl;
import org.sonar.ce.task.projectanalysis.measure.Measure;
import org.sonar.ce.task.projectanalysis.measure.MeasureRepositoryRule;
import org.sonar.ce.task.projectanalysis.metric.MetricRepositoryRule;
import org.sonar.core.issue.DefaultIssue;
import org.sonar.core.metric.SoftwareQualitiesMetrics;
import org.sonar.core.util.SequenceUuidFactory;
import org.sonar.db.DbTester;
import org.sonar.db.component.ComponentDto;
import org.sonar.db.issue.ImpactDto;
import org.sonar.db.issue.IssueGroupDto;
import org.sonar.db.issue.IssueImpactGroupDto;
import org.sonar.db.issue.IssueImpactSeverityGroupDto;
import org.sonar.db.rule.RuleDto;
import org.sonar.db.rule.RuleTags;
import org.sonar.server.rule.index.RuleIndexer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.sonar.api.issue.Issue.STATUS_OPEN;
import static org.sonar.api.issue.Issue.STATUS_RESOLVED;
import static org.sonar.api.issue.Issue.RESOLUTION_FALSE_POSITIVE;
import static org.sonar.api.measures.CoreMetrics.NEW_VIOLATIONS_KEY;
import static org.sonar.api.measures.CoreMetrics.VIOLATIONS_KEY;
import static org.sonar.db.component.ComponentTesting.newFileDto;

/**
 * The quality gate reads violations and new_violations. They are computed twice: at the end of an analysis by the
 * Compute Engine issue counter, and again after every issue change from the issue group statements of IssueDao and the
 * live issue counter. This test feeds one project to both and checks that they agree, with issues of a normal rule, of
 * a rule with the pqc-inventory system tag and of a rule that only has the same value as a tag of the organization.
 */
class ViolationCountsAcrossPathsTest {

  private static final String ORGANIZATION_UUID = "org-1";
  private static final String QUALITY_GATE_UUID = "quality-gate-1";
  private static final long LEAK_START = 1_500_000_000_000L;
  private static final long BEFORE_LEAK = LEAK_START - 1_000L;
  private static final long IN_LEAK = LEAK_START + 1_000L;

  @RegisterExtension
  private final DbTester db = DbTester.create(System2.INSTANCE);

  @RegisterExtension
  private final TreeRootHolderRule treeRootHolder = new TreeRootHolderRule();

  @RegisterExtension
  private final MetricRepositoryRule metricRepository = allIssueMetrics();

  @RegisterExtension
  private final MeasureRepositoryRule measureRepository = MeasureRepositoryRule.create(treeRootHolder, metricRepository);

  private final AnalysisMetadataHolderRule analysisMetadataHolder = new AnalysisMetadataHolderRule()
    .setOrganizationUuid(ORGANIZATION_UUID, QUALITY_GATE_UUID);

  private record SeededIssue(RuleDto rule, int fileIndex, @Nullable String resolution, long creationTime) {
  }

  private record Violations(long violations, long newViolations) {
  }

  @Test
  void analysis_and_live_recount_give_the_same_violations_and_new_violations() {
    RuleDto normalRule = db.rules().insert(RuleKey.of("xoo", "normal"), r -> r.setSystemTags(Set.of("cwe")));
    RuleDto inventoryRule = db.rules().insert(RuleKey.of("xoo", "inventory"), r -> r.setSystemTags(Set.of(RuleTags.PQC_INVENTORY)));
    RuleDto organizationTaggedRule = db.rules().insert(RuleKey.of("xoo", "organization-tagged"),
      r -> r.setOrganizationUuid(ORGANIZATION_UUID).setSystemTags(Set.of()).setTags(Set.of(RuleTags.PQC_INVENTORY)));
    ComponentDto project = db.components().insertPrivateProject().getMainBranchComponent();
    List<ComponentDto> files = List.of(db.components().insertComponent(newFileDto(project)), db.components().insertComponent(newFileDto(project)));
    List<SeededIssue> issues = List.of(
      // first file: two counted (one in the new code period), a resolved one, three of the inventory rule
      new SeededIssue(normalRule, 0, null, BEFORE_LEAK),
      new SeededIssue(normalRule, 0, null, IN_LEAK),
      new SeededIssue(normalRule, 0, RESOLUTION_FALSE_POSITIVE, IN_LEAK),
      new SeededIssue(inventoryRule, 0, null, BEFORE_LEAK),
      new SeededIssue(inventoryRule, 0, null, IN_LEAK),
      new SeededIssue(inventoryRule, 0, RESOLUTION_FALSE_POSITIVE, IN_LEAK),
      // second file: three counted (two in the new code period), one of the inventory rule
      new SeededIssue(organizationTaggedRule, 1, null, IN_LEAK),
      new SeededIssue(organizationTaggedRule, 1, null, BEFORE_LEAK),
      new SeededIssue(normalRule, 1, null, IN_LEAK),
      new SeededIssue(inventoryRule, 1, null, IN_LEAK));
    issues.forEach(issue -> insertInDb(project, files.get(issue.fileIndex()), issue));

    Violations analysisTotal = analysisCounts(issues).total();
    Violations liveTotal = liveCounts(files).total();

    assertThat(liveTotal).isEqualTo(analysisTotal);
    assertThat(analysisTotal).isEqualTo(new Violations(5, 3));
  }

  private void insertInDb(ComponentDto project, ComponentDto file, SeededIssue issue) {
    db.issues().insertIssue(issue.rule(), project, file, i -> i
      .setStatus(issue.resolution() == null ? STATUS_OPEN : STATUS_RESOLVED)
      .setResolution(issue.resolution())
      .setType(RuleType.CODE_SMELL)
      .setSeverity(org.sonar.api.rule.Severity.MAJOR)
      .setIssueCreationTime(issue.creationTime())
      .replaceAllImpacts(List.of(new ImpactDto(SoftwareQuality.MAINTAINABILITY, Severity.MEDIUM))));
  }

  private record CountsPerFile(List<Violations> perFile) {
    Violations total() {
      return new Violations(
        perFile.stream().mapToLong(Violations::violations).sum(),
        perFile.stream().mapToLong(Violations::newViolations).sum());
    }
  }

  private CountsPerFile liveCounts(List<ComponentDto> files) {
    List<String> uuids = files.stream().map(ComponentDto::uuid).toList();
    Map<String, List<IssueGroupDto>> groups = db.getDbClient().issueDao()
      .selectIssueGroupsByComponentUuids(db.getSession(), uuids, LEAK_START);
    Map<String, List<IssueImpactGroupDto>> impactGroups = db.getDbClient().issueDao()
      .selectIssueImpactGroupsByComponentUuids(db.getSession(), uuids, LEAK_START);
    Map<String, List<IssueImpactSeverityGroupDto>> impactSeverityGroups = db.getDbClient().issueDao()
      .selectIssueImpactSeverityGroupsByComponentUuids(db.getSession(), uuids, LEAK_START);

    List<Violations> perFile = new ArrayList<>();
    for (String uuid : uuids) {
      IssueCounter counter = new IssueCounter(
        groups.getOrDefault(uuid, List.of()),
        impactGroups.getOrDefault(uuid, List.of()),
        impactSeverityGroups.getOrDefault(uuid, List.of()));
      perFile.add(new Violations(counter.countUnresolved(false), counter.countUnresolved(true)));
    }
    return new CountsPerFile(perFile);
  }

  private CountsPerFile analysisCounts(List<SeededIssue> issues) {
    NewIssueClassifier newIssueClassifier = mock(NewIssueClassifier.class);
    when(newIssueClassifier.isEnabled()).thenReturn(true);
    when(newIssueClassifier.isNew(any(Component.class), any(DefaultIssue.class)))
      .thenAnswer(invocation -> invocation.getArgument(1, DefaultIssue.class).creationDate().getTime() > LEAK_START);
    AdHocRuleCreator adHocRuleCreator = new AdHocRuleCreator(db.getDbClient(), System2.INSTANCE, mock(RuleIndexer.class), new SequenceUuidFactory());
    RuleRepositoryImpl ruleRepository = new RuleRepositoryImpl(adHocRuleCreator, db.getDbClient(), analysisMetadataHolder);
    org.sonar.ce.task.projectanalysis.issue.IssueCounter counter = new org.sonar.ce.task.projectanalysis.issue.IssueCounter(
      metricRepository, measureRepository, newIssueClassifier, ruleRepository);

    List<Component> files = List.of(
      ReportComponent.builder(Component.Type.FILE, 1).build(),
      ReportComponent.builder(Component.Type.FILE, 2).build());
    Component project = ReportComponent.builder(Component.Type.PROJECT, 3).addChildren(files.toArray(new Component[0])).build();
    treeRootHolder.setRoot(project);

    int issueNumber = 0;
    for (int fileIndex = 0; fileIndex < files.size(); fileIndex++) {
      Component file = files.get(fileIndex);
      counter.beforeComponent(file);
      for (SeededIssue seeded : issues) {
        if (seeded.fileIndex() == fileIndex) {
          counter.onIssue(file, toDefaultIssue(++issueNumber, seeded));
        }
      }
      counter.afterComponent(file);
    }
    counter.beforeComponent(project);
    counter.afterComponent(project);

    List<Violations> perFile = files.stream().map(this::analysisViolationsOf).toList();
    assertThat(analysisViolationsOf(project)).isEqualTo(new CountsPerFile(perFile).total());
    return new CountsPerFile(perFile);
  }

  private Violations analysisViolationsOf(Component component) {
    Map<String, Measure> measures = measureRepository.getRawMeasures(component);
    return new Violations(measures.get(VIOLATIONS_KEY).getIntValue(), measures.get(NEW_VIOLATIONS_KEY).getIntValue());
  }

  private static DefaultIssue toDefaultIssue(int number, SeededIssue seeded) {
    DefaultIssue issue = new DefaultIssue()
      .setKey("issue-" + number)
      .setRuleKey(seeded.rule().getKey())
      .setType(RuleType.CODE_SMELL)
      .setSeverity(org.sonar.api.rule.Severity.MAJOR)
      .setStatus(seeded.resolution() == null ? STATUS_OPEN : STATUS_RESOLVED)
      .setResolution(seeded.resolution())
      .setCreationDate(new Date(seeded.creationTime()));
    issue.addImpact(SoftwareQuality.MAINTAINABILITY, Severity.MEDIUM);
    return issue;
  }

  private static MetricRepositoryRule allIssueMetrics() {
    MetricRepositoryRule metrics = new MetricRepositoryRule();
    for (org.sonar.api.measures.Metric<?> metric : CoreMetrics.getMetrics()) {
      metrics.add(metric);
    }
    for (org.sonar.api.measures.Metric<?> metric : new SoftwareQualitiesMetrics().getMetrics()) {
      metrics.add(metric);
    }
    return metrics;
  }
}
