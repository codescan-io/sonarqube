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
package org.sonar.db.ce;

import java.util.List;
import javax.annotation.CheckForNull;
import javax.annotation.Nullable;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.session.ResultHandler;
import org.sonar.db.Pagination;

public interface CeActivityMapper {

  @CheckForNull
  CeActivityDto selectByUuid(@Param("uuid") String uuid);

  List<CeActivityDto> selectByQuery(@Param("query") CeTaskQuery query, @Param("pagination") Pagination pagination);

  List<CeActivityDto> selectOlderThan(@Param("beforeDate") long beforeDate);

  List<CeActivityDto> selectNewerThan(@Param("afterDate") long afterDate);

  int countByQuery(@Param("query") CeTaskQuery query);

  int countLastByStatusAndEntityUuid(@Param("status") CeActivityDto.Status status, @Nullable @Param("entityUuid") String entityUuid);

  void insert(CeActivityDto dto);

  void clearIsLast(@Param("isLastKey") String isLastKey, @Param("updatedAt") long updatedAt);

  void clearMainIsLast(@Param("mainIsLastKey") String mainIsLastKey, @Param("updatedAt") long updatedAt);

  void deleteByUuids(@Param("uuids") List<String> uuids);

  @CheckForNull
  CeActivityDto selectLastByComponentUuidAndTaskType(@Param("componentUuid") String componentUuid, @Param("taskType") String taskType);

  short hasAnyFailedOrCancelledIssueSyncTask();

  List<CeActivityDto> selectByTaskType(@Param("taskType") String taskType);

  void scrollForOrganizationAnalytics(@Param("organizationUuid") String organizationUuid, @Nullable @Param("projectUuid") String projectUuid,
    @Param("fromSubmittedAt") long fromSubmittedAt, @Param("toSubmittedAt") long toSubmittedAt, ResultHandler<CeActivityAnalyticsDto> handler);

  List<AnalyticsTaskDto> selectForOrganizationAnalytics(@Param("query") AnalyticsTaskQuery query, @Param("pagination") Pagination pagination);

  int countForOrganizationAnalytics(@Param("query") AnalyticsTaskQuery query);

  List<String> selectProjectUuidsOfOrganization(@Param("organizationUuid") String organizationUuid);

  List<AnalyticsProjectTaskStatusDto> selectCurrentStatusesOfProjects(@Param("projectUuids") List<String> projectUuids);

  List<AnalyticsProjectActivityDto> selectAnalyzedProjects(@Param("organizationUuid") String organizationUuid,
    @Nullable @Param("projectUuid") String projectUuid, @Param("fromSubmittedAt") long fromSubmittedAt, @Param("toSubmittedAt") long toSubmittedAt, @Param("pagination") Pagination pagination);

  int countAnalyzedProjects(@Param("organizationUuid") String organizationUuid, @Nullable @Param("projectUuid") String projectUuid,
    @Param("fromSubmittedAt") long fromSubmittedAt,
    @Param("toSubmittedAt") long toSubmittedAt);

  List<AnalyticsProjectActivityDto> selectNotAnalyzedProjects(@Param("organizationUuid") String organizationUuid,
    @Nullable @Param("projectUuid") String projectUuid, @Param("fromSubmittedAt") long fromSubmittedAt, @Param("toSubmittedAt") long toSubmittedAt, @Param("pagination") Pagination pagination);

  int countNotAnalyzedProjects(@Param("organizationUuid") String organizationUuid, @Nullable @Param("projectUuid") String projectUuid,
    @Param("fromSubmittedAt") long fromSubmittedAt,
    @Param("toSubmittedAt") long toSubmittedAt);
}
