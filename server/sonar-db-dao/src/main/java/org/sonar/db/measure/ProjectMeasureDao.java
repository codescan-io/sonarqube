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
package org.sonar.db.measure;

import com.google.common.collect.Lists;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import javax.annotation.Nullable;
import org.apache.ibatis.executor.result.DefaultResultContext;
import org.apache.ibatis.session.ResultHandler;
import org.sonar.core.util.UuidFactory;
import org.sonar.db.Dao;
import org.sonar.db.DbSession;

public class ProjectMeasureDao implements Dao {

  /** Main branches whose state before a period each query reads. */
  static final int HISTORY_BRANCHES_PER_QUERY = 50;

  private final UuidFactory uuidFactory;

  public ProjectMeasureDao(UuidFactory uuidFactory) {
    this.uuidFactory = uuidFactory;
  }

  public Optional<ProjectMeasureDto> selectLastMeasure(DbSession dbSession, String componentUuid, String metricKey) {
    return Optional.ofNullable(mapper(dbSession).selectLastMeasure(componentUuid, metricKey));
  }

  public Optional<ProjectMeasureDto> selectMeasure(DbSession dbSession, String analysisUuid, String componentUuid, String metricKey) {
    return Optional.ofNullable(mapper(dbSession).selectMeasure(analysisUuid, componentUuid, metricKey));
  }

  /**
   * Select measures of:
   * - one component
   * - for a list of metrics
   * - with analysis from a date (inclusive) - optional
   * - with analysis to a date (exclusive) - optional
   *
   * If no constraints on dates, all the history is returned
   */
  public List<ProjectMeasureDto> selectPastMeasures(DbSession dbSession, PastMeasureQuery query) {
    return mapper(dbSession).selectPastMeasuresOnSeveralAnalyses(query);
  }

  public void insert(DbSession session, ProjectMeasureDto projectMeasureDto) {
    projectMeasureDto.setUuid(uuidFactory.create());
    mapper(session).insert(projectMeasureDto);
  }

  public void insert(DbSession session, Collection<ProjectMeasureDto> items) {
    for (ProjectMeasureDto item : items) {
      item.setUuid(uuidFactory.create());
      insert(session, item);
    }
  }

  public void insert(DbSession session, ProjectMeasureDto item, ProjectMeasureDto... others) {
    insert(session, Lists.asList(item, others));
  }

  private static ProjectMeasureMapper mapper(DbSession session) {
    return session.getMapper(ProjectMeasureMapper.class);
  }

  /**
   * Streams the given measures of every main branch analysis of the organization's projects in [{@code periodStart},
   * {@code toDate}), oldest first, preceded by the latest value of each measure of each main branch before
   * {@code periodStart}, however old: the state each project starts the period with. Only the main branch of the project
   * {@code projectUuid} when it is set. {@code mainBranchUuids} are those main branches, as
   * {@code BranchDao#selectMainBranchUuidsByOrganization} returns them for projects; the state before the period is read for them.
   */
  public void scrollMainBranchHistoryForOrganization(DbSession dbSession, String organizationUuid, @Nullable String projectUuid,
    List<String> mainBranchUuids, long periodStart, long toDate, List<String> metricKeys, ResultHandler<MainBranchMeasureHistoryDto> handler) {
    ProjectMeasureMapper mapper = mapper(dbSession);
    // The state before the period, a few main branches at a time, handed over as each group is read. Its rows are all older than
    // the period's, so they come first, then those of the period, as one query ordered by date would. A branch's rows are all in
    // its group, and the period has no bucket before them, so the order between groups changes nothing.
    DefaultResultContext<MainBranchMeasureHistoryDto> context = new DefaultResultContext<>();
    for (List<String> branches : Lists.partition(mainBranchUuids, HISTORY_BRANCHES_PER_QUERY)) {
      List<MainBranchMeasureHistoryDto> before = latestBefore(mapper, branches, periodStart, metricKeys);
      before.sort(Comparator.comparingLong(MainBranchMeasureHistoryDto::getAnalysisDate));
      for (MainBranchMeasureHistoryDto measure : before) {
        context.nextResultObject(measure);
        handler.handleResult(context);
        if (context.isStopped()) {
          return;
        }
      }
    }
    mapper.scrollMainBranchMeasuresInPeriod(organizationUuid, projectUuid, periodStart, toDate, metricKeys, handler);
  }

  /**
   * Per main branch and metric, the latest value before {@code periodStart}. Most come from the latest analysis of the branch;
   * a metric that analysis did not save is looked for in the earlier ones, for the branches that miss it only.
   */
  private static List<MainBranchMeasureHistoryDto> latestBefore(ProjectMeasureMapper mapper, List<String> branches, long periodStart,
    List<String> metricKeys) {
    // what each branch has, by metric: rows can repeat, so they are not counted. A branch without any row was not analyzed before
    // the period; one with a row without metric was, but that analysis saved none of the metrics
    List<MainBranchMeasureHistoryDto> found = new ArrayList<>();
    Set<String> analyzed = new HashSet<>();
    Map<String, Set<String>> metricsByBranch = new HashMap<>();
    for (MainBranchMeasureHistoryDto measure : mapper.selectMainBranchMeasuresOfLatestAnalysisBefore(branches, periodStart, metricKeys)) {
      analyzed.add(measure.getBranchUuid());
      if (measure.getMetricKey() != null) {
        found.add(measure);
        metricsByBranch.computeIfAbsent(measure.getBranchUuid(), k -> new HashSet<>()).add(measure.getMetricKey());
      }
    }
    // only the branches analyzed before the period can have an older value of the metrics their latest analysis did not save
    List<String> missing = branches.stream()
      .filter(analyzed::contains)
      .filter(branch -> !metricsByBranch.getOrDefault(branch, Set.of()).containsAll(metricKeys))
      .toList();
    if (missing.isEmpty()) {
      return found;
    }
    // only the metrics some of those branches miss: the search through older analyses is then no wider than needed
    List<String> missingMetrics = metricKeys.stream()
      .filter(metric -> missing.stream().anyMatch(branch -> !metricsByBranch.getOrDefault(branch, Set.of()).contains(metric)))
      .toList();
    for (MainBranchMeasureHistoryDto measure : mapper.selectMainBranchMeasuresLatestByMetricBefore(missing, periodStart, missingMetrics)) {
      if (!metricsByBranch.getOrDefault(measure.getBranchUuid(), Set.of()).contains(measure.getMetricKey())) {
        found.add(measure);
      }
    }
    return found;
  }
}
