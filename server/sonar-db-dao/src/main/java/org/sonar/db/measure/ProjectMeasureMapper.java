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

import java.util.List;
import javax.annotation.CheckForNull;
import javax.annotation.Nullable;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.session.ResultHandler;

public interface ProjectMeasureMapper {

  @CheckForNull
  ProjectMeasureDto selectLastMeasure(
    @Param("componentUuid") String componentUuid,
    @Param("metricKey") String metricKey
  );

  @CheckForNull
  ProjectMeasureDto selectMeasure(
    @Param("analysisUuid") String analysisUuid,
    @Param("componentUuid") String componentUuid,
    @Param("metricKey") String metricKey
  );

  List<ProjectMeasureDto> selectPastMeasuresOnSeveralAnalyses(@Param("query") PastMeasureQuery query);

  void insert(ProjectMeasureDto projectMeasureDto);

  List<MainBranchMeasureHistoryDto> selectMainBranchMeasuresOfLatestAnalysisBefore(@Param("branchUuids") List<String> branchUuids,
    @Param("periodStart") long periodStart, @Param("metricKeys") List<String> metricKeys);

  List<MainBranchMeasureHistoryDto> selectMainBranchMeasuresLatestByMetricBefore(@Param("branchUuids") List<String> branchUuids,
    @Param("periodStart") long periodStart, @Param("metricKeys") List<String> metricKeys);

  void scrollMainBranchMeasuresInPeriod(@Param("organizationUuid") String organizationUuid, @Nullable @Param("projectUuid") String projectUuid,
    @Param("periodStart") long periodStart, @Param("toDate") long toDate, @Param("metricKeys") List<String> metricKeys,
    ResultHandler<MainBranchMeasureHistoryDto> handler);
}
