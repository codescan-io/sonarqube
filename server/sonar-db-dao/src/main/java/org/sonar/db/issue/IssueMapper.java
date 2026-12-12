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
import java.util.Map;
import java.util.Set;
import javax.annotation.Nullable;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.cursor.Cursor;
import org.apache.ibatis.session.ResultHandler;
import org.sonar.db.Pagination;
import org.sonar.db.component.ComponentDto;

public interface IssueMapper {

  IssueDto selectByKey(String key);

  Set<String> selectComponentUuidsOfOpenIssuesForProjectUuid(String projectUuid);

  List<IssueDto> selectByKeys(List<String> keys);

  /**
   * The issues of one rule on the given components, in the given statuses, on the given lines (and on no line when
   * {@code includeNullLine}), as key, branch, line and message only. At least one of {@code lines} and
   * {@code includeNullLine} must select something.
   */
  void scrollProliferationCandidates(@Param("componentUuids") Collection<String> componentUuids,
    @Param("ruleUuid") String ruleUuid, @Param("statuses") Collection<String> statuses,
    @Param("lines") Collection<Integer> lines, @Param("includeNullLine") boolean includeNullLine,
    ResultHandler<ProliferationCandidateDto> handler);

  Set<String> selectIssueKeysByComponentUuid(@Param("componentUuid") String componentUuid);

  Set<String> selectIssueKeysByComponentUuidWithFilters(@Param("componentUuid") String componentUuid,
    @Param("includingRepositories") List<String> includingRepositories,
    @Param("excludingRepositories") List<String> excludingRepositories,
    @Param("languages") List<String> languages, @Param("pagination") Pagination pagination);

  Set<String> selectIssueKeysByComponentUuidAndChangedSinceDate(@Param("componentUuid") String componentUuid,
    @Param("changedSince") long changedSince,
    @Param("includingRepositories") List<String> includingRepositories,
    @Param("excludingRepositories") List<String> excludingRepositories,
    @Param("languages") List<String> languages, @Param("pagination") Pagination pagination);

  List<IssueDto> selectByKeysIfNotUpdatedAt(@Param("keys") List<String> keys, @Param("updatedAt") long updatedAt);

  List<PrIssueDto> selectOpenByComponentUuids(List<String> componentUuids);

  void insert(IssueDto issue);

  int update(IssueDto issue);

  int updateProliferated(@Param("dto") IssueDto issue, @Param("statuses") Collection<String> statuses);

  /**
   * CodeScan: the keys a bulk transition would actually move, with the status each is moving from, read in the
   * same transaction as {@link #bulkTransition} and under the same predicate - see IssueMapper.xml's
   * {@code transitionablePredicate}, which both share with the changelog inserts.
   */
  List<IssueKeyStatusDto> selectTransitionable(@Param("keys") List<String> keys,
    @Param("branchUuid") String branchUuid);

  /** CodeScan: one statement for a whole chunk, in place of one update per issue. */
  int bulkTransition(@Param("keys") List<String> keys, @Param("branchUuid") String branchUuid,
    @Param("resolution") String resolution, @Nullable @Param("expiresAt") Long expiresAt, @Param("now") long now);

  /** CodeScan: the source issue a resolution transfer paired each of {@code keys} with, and its resolution. */
  List<IssueExceptionSourceDto> selectExceptionSourcesOfTransfer(@Param("transferUuid") String transferUuid,
    @Param("keys") List<String> keys);

  /**
   * CodeScan: as {@link #bulkTransition}, for proliferation - writes the expiry, leaves the assignee alone, and
   * takes the candidate statuses as a parameter.
   */
  int bulkTransitionWithExpiry(@Param("keys") List<String> keys, @Param("resolution") String resolution,
    @Param("expiresAt") @Nullable Long expiresAt, @Param("markedAt") long markedAt, @Param("now") long now,
    @Param("statuses") Collection<String> statuses);


  List<String> selectProliferatedKeys(@Param("keys") List<String> keys, @Param("now") long now);

  void insertAsNewCodeOnReferenceBranch(NewCodeReferenceIssueDto issue);

  void insertIssueImpact(@Param("issueKey") String issueKey, @Param("dto") ImpactDto issue);

  void deleteAsNewCodeOnReferenceBranch(String issueKey);

  int updateIfBeforeSelectedDate(IssueDto issue);

  void scrollNonClosedByComponentUuid(@Param("componentUuid") String componentUuid, ResultHandler<IssueDto> handler);

  void scrollClosedByComponentUuid(@Param("componentUuid") String componentUuid, @Param("closeDateAfter") long closeDateAfter, ResultHandler<IssueDto> handler);

  Cursor<IndexedIssueDto> scrollIssuesForIndexation(@Nullable @Param("branchUuid") String branchUuid,
    @Nullable @Param("issueKeys") Collection<String> issueKeys);

  Cursor<IndexedIssueDto> scrollIssuesForIndexationForMigration(@Param("branchUuid") String branchUuid,
    @Param("ruleUuids") Collection<String> ruleUuids);

  List<String> selectBranchUuidsForRuleUuids(@Param("ruleUuids") Collection<String> ruleUuids);

  Collection<IssueGroupDto> selectIssueGroupsByComponent(@Param("component") ComponentDto component, @Param("leakPeriodBeginningDate") long leakPeriodBeginningDate);

  Collection<IssueImpactGroupDto> selectIssueImpactGroupsByComponent(@Param("component") ComponentDto component, @Param("leakPeriodBeginningDate") long leakPeriodBeginningDate);

  Collection<IssueImpactSeverityGroupDto> selectIssueImpactSeverityGroupsByComponent(@Param("component") ComponentDto component,
    @Param("leakPeriodBeginningDate") long leakPeriodBeginningDate);

  /** As the three statements above, for several components at once; each row carries its component uuid. */
  List<IssueGroupDto> selectIssueGroupsByComponentUuids(@Param("componentUuids") Collection<String> componentUuids,
    @Param("leakPeriodBeginningDate") long leakPeriodBeginningDate);

  List<IssueImpactGroupDto> selectIssueImpactGroupsByComponentUuids(
    @Param("componentUuids") Collection<String> componentUuids,
    @Param("leakPeriodBeginningDate") long leakPeriodBeginningDate);

  List<IssueImpactSeverityGroupDto> selectIssueImpactSeverityGroupsByComponentUuids(
    @Param("componentUuids") Collection<String> componentUuids,
    @Param("leakPeriodBeginningDate") long leakPeriodBeginningDate);

  List<IssueDto> selectByBranch(@Param("keys") Set<String> keys, @Nullable @Param("changedSince") Long changedSince);

  List<String> selectRecentlyClosedIssues(@Param("queryParams") IssueQueryParams issueQueryParams);

  List<String> selectIssueKeysByQuery(@Param("query") IssueListQuery issueListQuery, @Param("pagination") Pagination pagination);

  void deleteIssueImpacts(String issueKey);

  void updateIssueResolutionExpiryDate(@Param("issueKey") String issueKey, @Param("expiryDate") Long expiryDate);

  void scrollCreationDatesForOrganization(@Param("organizationUuid") String organizationUuid, @Nullable @Param("projectUuid") String projectUuid,
    @Param("fromDate") long fromDate,
    @Param("toDate") long toDate, ResultHandler<Long> handler);

  void scrollFixedSecurityIssuesForOrganization(@Param("organizationUuid") String organizationUuid, @Nullable @Param("projectUuid") String projectUuid,
    @Param("fromDate") long fromDate,
    @Param("toDate") long toDate, ResultHandler<SecurityIssueDatesDto> handler);

  List<SecurityOpenIssuesCountDto> countOpenSecurityIssuesForOrganization(@Param("organizationUuid") String organizationUuid,
    @Nullable @Param("projectUuid") String projectUuid,
    @Param("slaCutoffs") Map<String, Long> slaCutoffs, @Param("defaultSlaCutoff") long defaultSlaCutoff);

  List<AnalyticsIssueDto> selectExceptionsForOrganization(@Param("organizationUuid") String organizationUuid,
    @Param("resolutions") Collection<String> resolutions, @Nullable @Param("projectUuid") String projectUuid,
    @Param("pagination") Pagination pagination);

  int countExceptionsForOrganization(@Param("organizationUuid") String organizationUuid, @Param("resolutions") Collection<String> resolutions,
    @Nullable @Param("projectUuid") String projectUuid);

  List<IssueGroupCountDto> countExceptionsByExpiryForOrganization(@Param("organizationUuid") String organizationUuid,
    @Param("now") long now, @Param("soon") long soon);

  int countHotspotsToReviewForOrganization(@Param("organizationUuid") String organizationUuid);

  List<AnalyticsIssueDto> selectIssuesCreatedOnBranch(@Param("branchUuid") String branchUuid, @Param("fromDate") long fromDate,
    @Nullable @Param("toDate") Long toDate, @Param("pagination") Pagination pagination);

  List<IssueGroupCountDto> countIssuesCreatedOnBranch(@Param("branchUuid") String branchUuid, @Param("fromDate") long fromDate,
    @Nullable @Param("toDate") Long toDate);

  List<AnalyticsIssueDto> selectIssuesClosedOnBranch(@Param("branchUuid") String branchUuid, @Param("fromDate") long fromDate,
    @Param("toDate") long toDate, @Param("pagination") Pagination pagination);

  List<IssueGroupCountDto> countIssuesClosedOnBranch(@Param("branchUuid") String branchUuid, @Param("fromDate") long fromDate,
    @Param("toDate") long toDate);

  List<IssueGroupCountDto> countCustomRuleIssuesForOrganization(@Param("organizationUuid") String organizationUuid,
    @Nullable @Param("projectUuid") String projectUuid, @Param("ruleUuids") List<String> ruleUuids);

  void scrollCustomRuleIssuesForOrganization(@Param("organizationUuid") String organizationUuid, @Nullable @Param("projectUuid") String projectUuid,
    @Param("fromDate") long fromDate,
    @Param("toDate") long toDate, ResultHandler<AnalyticsIssueDto> handler);
}
