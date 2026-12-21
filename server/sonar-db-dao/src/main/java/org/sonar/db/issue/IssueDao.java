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

import com.google.common.collect.Lists;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.Optional;
import java.util.Set;
import java.util.function.Consumer;
import javax.annotation.Nullable;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.cursor.Cursor;
import org.apache.ibatis.session.ResultHandler;
import org.sonar.db.Dao;
import org.sonar.db.DbSession;
import org.sonar.db.Pagination;
import org.sonar.db.RowNotFoundException;
import org.sonar.db.component.ComponentDto;

import static java.util.stream.Collectors.groupingBy;
import static org.sonar.db.DatabaseUtils.PARTITION_SIZE_FOR_ORACLE;
import static org.sonar.db.DatabaseUtils.executeLargeInputs;
import static org.sonar.db.DatabaseUtils.executeLargeUpdates;

public class IssueDao implements Dao {

  /** Main branches read by each security remediation query: small enough for a short query, few enough queries in all. */
  static final int SECURITY_BRANCHES_PER_QUERY = 50;

  public static final int DEFAULT_PAGE_SIZE = 1000;
  public static final int BIG_PAGE_SIZE = 1000000;

  /**
   * Components per statement for the two impact-group statements. They join issues_impacts, and with a long
   * component list PostgreSQL overestimates the matching issues and hashes the whole of issues_impacts instead of
   * probing its primary key per issue (about 30 ms instead of under 1 ms for 300 files on a 500,000-issue
   * project). Short lists keep the index plan.
   */
  private static final int IMPACT_GROUPS_PARTITION_SIZE = 50;

  public Optional<IssueDto> selectByKey(DbSession session, String key) {
    return Optional.ofNullable(mapper(session).selectByKey(key));
  }

  public IssueDto selectOrFailByKey(DbSession session, String key) {
    Optional<IssueDto> issue = selectByKey(session, key);
    if (issue.isEmpty()) {
      throw new RowNotFoundException(String.format("Issue with key '%s' does not exist", key));
    }
    return issue.get();
  }

  /**
   * Gets a list issues by their keys. The result does NOT contain {@code null} values for issues not found, so
   * the size of result may be less than the number of keys. A single issue is returned
   * if input keys contain multiple occurrences of a key.
   * <p>Results may be in a different order as input keys.</p>
   */
  public List<IssueDto> selectByKeys(DbSession session, Collection<String> keys) {
    return executeLargeInputs(keys, mapper(session)::selectByKeys);
  }

  /**
   * Streams the proliferation candidates of one rule on one file: the issues on {@code componentUuids} (the file on
   * each target branch) in {@code statuses} whose line is one of {@code lines}, or is null when
   * {@code includeNullLine}. The line filter is in the statement so the rows read are bounded by the lines being
   * marked rather than by the rule's whole footprint on the file, and only the four columns matching needs are
   * read. Both lists are partitioned for the dialects' IN-list limit; the null-line branch is asked once.
   */
  public void scrollProliferationCandidates(DbSession session, Collection<String> componentUuids, String ruleUuid,
    Collection<String> statuses, Collection<Integer> lines, boolean includeNullLine,
    Consumer<ProliferationCandidateDto> consumer) {
    if (componentUuids.isEmpty() || statuses.isEmpty() || (lines.isEmpty() && !includeNullLine)) {
      return;
    }
    ResultHandler<ProliferationCandidateDto> handler = context -> consumer.accept(context.getResultObject());
    List<List<Integer>> linePartitions = lines.isEmpty()
      ? List.of(List.of())
      : Lists.partition(List.copyOf(lines), PARTITION_SIZE_FOR_ORACLE);
    for (List<String> components : Lists.partition(List.copyOf(componentUuids), PARTITION_SIZE_FOR_ORACLE)) {
      boolean nullLinePending = includeNullLine;
      for (List<Integer> linePartition : linePartitions) {
        mapper(session).scrollProliferationCandidates(components, ruleUuid, statuses, linePartition,
          nullLinePending, handler);
        nullLinePending = false;
      }
    }
  }

  public Set<String> selectIssueKeysByComponentUuid(DbSession session, String componentUuid) {
    return mapper(session).selectIssueKeysByComponentUuid(componentUuid);
  }

  public Set<String> selectIssueKeysByComponentUuid(DbSession session, String componentUuid,
    List<String> includingRepositories, List<String> excludingRepositories,
    List<String> languages, int page) {
    return mapper(session).selectIssueKeysByComponentUuidWithFilters(componentUuid, includingRepositories, excludingRepositories,
      languages, Pagination.forPage(page).andSize(BIG_PAGE_SIZE));
  }

  public Set<String> selectIssueKeysByComponentUuidAndChangedSinceDate(DbSession session, String componentUuid, long changedSince,
    List<String> includingRepositories, List<String> excludingRepositories,
    List<String> languages, int page) {
    return mapper(session).selectIssueKeysByComponentUuidAndChangedSinceDate(componentUuid, changedSince,
      includingRepositories, excludingRepositories, languages, Pagination.forPage(page).andSize(BIG_PAGE_SIZE));
  }

  public Set<String> selectComponentUuidsOfOpenIssuesForProjectUuid(DbSession session, String projectUuid) {
    return mapper(session).selectComponentUuidsOfOpenIssuesForProjectUuid(projectUuid);
  }

  public List<PrIssueDto> selectOpenByComponentUuids(DbSession dbSession, Collection<String> componentUuids) {
    return executeLargeInputs(componentUuids, mapper(dbSession)::selectOpenByComponentUuids);
  }

  public Collection<IssueGroupDto> selectIssueGroupsByComponent(DbSession dbSession, ComponentDto component, long leakPeriodBeginningDate) {
    return mapper(dbSession).selectIssueGroupsByComponent(component, leakPeriodBeginningDate);
  }

  public Collection<IssueImpactGroupDto> selectIssueImpactGroupsByComponent(DbSession dbSession, ComponentDto component, long leakPeriodBeginningDate) {
    return mapper(dbSession).selectIssueImpactGroupsByComponent(component, leakPeriodBeginningDate);
  }

  public Collection<IssueImpactSeverityGroupDto> selectIssueImpactSeverityGroupsByComponent(DbSession dbSession, ComponentDto component,
    long leakPeriodBeginningDate) {
    return mapper(dbSession).selectIssueImpactSeverityGroupsByComponent(component, leakPeriodBeginningDate);
  }

  /**
   * {@link #selectIssueGroupsByComponent} for several components in one statement per partition, grouped by
   * component uuid. A component with no issue is absent from the map.
   */
  public Map<String, List<IssueGroupDto>> selectIssueGroupsByComponentUuids(DbSession dbSession,
    Collection<String> componentUuids, long leakPeriodBeginningDate) {
    return executeLargeInputs(componentUuids,
      partition -> mapper(dbSession).selectIssueGroupsByComponentUuids(partition, leakPeriodBeginningDate))
      .stream().collect(groupingBy(IssueGroupDto::getComponentUuid));
  }

  /**
   * {@link #selectIssueImpactGroupsByComponent} for several components, grouped by component uuid. Partitioned by
   * {@link #IMPACT_GROUPS_PARTITION_SIZE}: see there.
   */
  public Map<String, List<IssueImpactGroupDto>> selectIssueImpactGroupsByComponentUuids(DbSession dbSession,
    Collection<String> componentUuids, long leakPeriodBeginningDate) {
    return executeLargeInputs(componentUuids,
      partition -> mapper(dbSession).selectIssueImpactGroupsByComponentUuids(partition, leakPeriodBeginningDate),
      size -> Math.min(size, IMPACT_GROUPS_PARTITION_SIZE))
      .stream().collect(groupingBy(IssueImpactGroupDto::getComponentUuid));
  }

  /**
   * {@link #selectIssueImpactSeverityGroupsByComponent} for several components, grouped by component uuid.
   * Partitioned by {@link #IMPACT_GROUPS_PARTITION_SIZE}: see there.
   */
  public Map<String, List<IssueImpactSeverityGroupDto>> selectIssueImpactSeverityGroupsByComponentUuids(
    DbSession dbSession, Collection<String> componentUuids, long leakPeriodBeginningDate) {
    return executeLargeInputs(componentUuids,
      partition -> mapper(dbSession).selectIssueImpactSeverityGroupsByComponentUuids(partition,
        leakPeriodBeginningDate),
      size -> Math.min(size, IMPACT_GROUPS_PARTITION_SIZE))
      .stream().collect(groupingBy(IssueImpactSeverityGroupDto::getComponentUuid));
  }

  public Cursor<IndexedIssueDto> scrollIssuesForIndexation(DbSession dbSession, @Nullable @Param("branchUuid") String branchUuid,
    @Nullable @Param("issueKeys") Collection<String> issueKeys) {
    return mapper(dbSession).scrollIssuesForIndexation(branchUuid, issueKeys);
  }

  /**
   * Streams the issues of ONE branch whose rule is one of {@code ruleUuids} (the ai_code_fix_enabled, non-REMOVED rules,
   * looked up once by the caller). Used by BackfillCodefixStatusMigration, which runs one of these per branch, several
   * at a time. One branch at a time on purpose: the query has to sort by issue key, and Postgres cannot sort and stream
   * at the same time, so one query over the whole table had to sort everything before returning its first row.
   *
   * <p>It writes {@code codefixStatus = COALESCE(codefix_status, 'AVAILABLE')} — everything in scope becomes AVAILABLE,
   * keeping any value already stored. That is blunter than what normal analysis indexing writes, on purpose: old issues
   * have no {@code issue_ai_metadata}, so the extra check analysis applies would leave the variable-naming rules NULL,
   * and the point of the backfill is to mark them all.
   */
  public Cursor<IndexedIssueDto> scrollIssuesForIndexationByBranchAndRuleUuids(DbSession dbSession, String branchUuid,
    Collection<String> ruleUuids) {
    return mapper(dbSession).scrollIssuesForIndexationForMigration(branchUuid, ruleUuids);
  }

  /**
   * The branches that have at least one issue on one of {@code ruleUuids}. ({@code issues.project_uuid} holds the branch
   * uuid, despite the name.) This is the work list for BackfillCodefixStatusMigration: one pass over the matching
   * issues, no joins, and only the branches that actually have something to do.
   *
   * <p><b>Biggest branches first, and callers must keep that order.</b> The migration hands these to a fixed pool of
   * threads, so the run is only finished when the slowest thread is. Starting with the biggest branches stops a huge one
   * from being picked up near the end and grinding away on its own while every other thread sits idle.
   */
  public List<String> selectBranchUuidsForRuleUuids(DbSession dbSession, Collection<String> ruleUuids) {
    return mapper(dbSession).selectBranchUuidsForRuleUuids(ruleUuids);
  }

  public void insert(DbSession session, IssueDto dto) {
    mapper(session).insert(dto);
    insertIssueImpacts(session, dto);
  }

  /**
   * In certain circumstances, most notably persisting issues in the CE, importing issues and web issue storage, we wish to avoid persisting
   * both issues and their issue impacts in the same batch transactions, as this introduces a significant performance regression. In those
   * situations, issues will be inserted first, and then subsequently their issue impacts using
   * {@link IssueDao#insertIssueImpacts(DbSession, IssueDto) ()}.
   */
  public void insertWithoutImpacts(DbSession session, IssueDto dto) {
    mapper(session).insert(dto);
  }

  public void insertIssueImpacts(DbSession session, IssueDto issueDto) {
    IssueMapper mapper = mapper(session);
    issueDto.getImpacts()
      .forEach(impact -> mapper.insertIssueImpact(issueDto.getKey(), impact));
  }

  private void updateIssueImpacts(DbSession session, IssueDto issueDto) {
    deleteIssueImpacts(session, issueDto);
    insertIssueImpacts(session, issueDto);
  }

  public void deleteIssueImpacts(DbSession session, IssueDto issueDto) {
    mapper(session).deleteIssueImpacts(issueDto.getKey());
  }

  public void insert(DbSession session, IssueDto dto, IssueDto... others) {
    insert(session, dto);
    for (IssueDto other : others) {
      insert(session, other);
    }
  }

  public void update(DbSession session, IssueDto dto) {
    mapper(session).update(dto);
    updateIssueImpacts(session, dto);
  }

  /**
   * CodeScan: the issues a bulk transition would move, with the status each moves from. Read in the same
   * transaction as {@link #bulkTransition} and under the same predicate, so the caller can write the changelog
   * from this result instead of reading the issues back afterwards.
   */
  public List<IssueKeyStatusDto> selectTransitionable(DbSession session, Collection<String> keys,
    String branchUuid) {
    return executeLargeInputs(keys, partition -> mapper(session).selectTransitionable(partition, branchUuid));
  }

  /** CodeScan: the source {@code transferUuid} paired each of {@code keys} with, and the resolution and expiry
   * it carries now; the caller judges whether that is still an unexpired exception. One row per source. */
  public List<IssueExceptionSourceDto> selectExceptionSourcesOfTransfer(DbSession session, String transferUuid,
    Collection<String> keys) {
    return executeLargeInputs(keys, partition -> mapper(session).selectExceptionSourcesOfTransfer(transferUuid,
      partition));
  }

  /**
   * CodeScan: resolves a whole chunk of issues in one statement per partition rather than one per issue, under the
   * same predicate as {@link #selectTransitionable}. {@code expiresAt} is written as the exception expiry; null
   * clears it, as the workflow does for any other resolution.
   *
   * <p>No row count is returned, and none can be: the caller runs this in a batch session so the chunk and its
   * changelog commit together, and a batched statement has not executed when the call returns - MyBatis answers
   * with {@code Integer.MIN_VALUE}, its batch sentinel, not a count. Reading the rows back to count them is the
   * round trip this whole path exists to avoid.
   *
   * <p>No row lock is held between the select and this update either, so a concurrent writer can leave the two
   * disagreeing. See BulkTransitionAction for what that costs and why it is accepted.
   */
  public void bulkTransition(DbSession session, Collection<String> keys, String branchUuid, String resolution,
    @Nullable Long expiresAt, long now) {
    executeLargeUpdates(keys,
      partition -> mapper(session).bulkTransition(partition, branchUuid, resolution, expiresAt, now));
  }


  /**
   * @param markedAt when the marking being copied was made, written to {@code issue_update_date}
   * @param now      when this statement runs, written to {@code updated_at}
   */
  public int bulkTransitionWithExpiry(DbSession session, Collection<String> keys, String resolution,
    @Nullable Long expiresAt, long markedAt, long now, Collection<String> statuses) {
    if (keys.isEmpty() || statuses.isEmpty()) {
      return 0;
    }
    AtomicInteger updated = new AtomicInteger();
    executeLargeUpdates(keys, partition -> updated
      .addAndGet(mapper(session).bulkTransitionWithExpiry(partition, resolution, expiresAt, markedAt, now, statuses)));
    return updated.get();
  }


  public List<String> selectProliferatedKeys(DbSession session, Collection<String> keys, long now) {
    return executeLargeInputs(keys, partition -> mapper(session).selectProliferatedKeys(partition, now));
  }

  /**
   * Update issue without updating issue impacts. Used only in batch update.
   * Issue impacts should be updated separately.
   */
  public void updateWithoutIssueImpacts(DbSession session, IssueDto dto) {
    mapper(session).update(dto);
  }


  public int updateProliferated(DbSession session, IssueDto dto, Collection<String> statuses) {
    return mapper(session).updateProliferated(dto, statuses);
  }

  public boolean updateIfBeforeSelectedDate(DbSession session, IssueDto dto) {
    return mapper(session).updateIfBeforeSelectedDate(dto) != 0;
  }

  public List<IssueDto> selectByKeysIfNotUpdatedAt(DbSession session, List<String> keys, long updatedAt) {
    return mapper(session).selectByKeysIfNotUpdatedAt(keys, updatedAt);
  }

  public void insertAsNewCodeOnReferenceBranch(DbSession session, NewCodeReferenceIssueDto dto) {
    mapper(session).insertAsNewCodeOnReferenceBranch(dto);
  }

  public void deleteAsNewCodeOnReferenceBranch(DbSession session, String issueKey) {
    mapper(session).deleteAsNewCodeOnReferenceBranch(issueKey);
  }

  /**
   * Streams the creation date of every issue (not hotspot) of the organization's main branches created in the period; only of the
   * main branch of the project {@code projectUuid} when it is set.
   */
  public void scrollCreationDatesForOrganization(DbSession session, String organizationUuid, @Nullable String projectUuid, long fromDate,
    long toDate, ResultHandler<Long> handler) {
    mapper(session).scrollCreationDatesForOrganization(organizationUuid, projectUuid, fromDate, toDate, handler);
  }

  /**
   * Streams the issues (not hotspots) with a security impact of the main branches {@code mainBranchUuids} that were fixed, and
   * closed, in [{@code fromDate}, {@code toDate}). Closed issues are deleted after the closed issues retention period.
   * The branches are read {@value #SECURITY_BRANCHES_PER_QUERY} at a time, so that no single query covers a whole organization.
   */
  public void scrollFixedSecurityIssuesOfBranches(DbSession session, List<String> mainBranchUuids, long fromDate, long toDate,
    ResultHandler<SecurityIssueDatesDto> handler) {
    boolean[] stopped = {false};
    ResultHandler<SecurityIssueDatesDto> stopping = context -> {
      handler.handleResult(context);
      stopped[0] = context.isStopped();
    };
    for (List<String> branches : Lists.partition(mainBranchUuids, SECURITY_BRANCHES_PER_QUERY)) {
      mapper(session).scrollFixedSecurityIssuesOfBranches(branches, fromDate, toDate, stopping);
      // a handler that stops ends the whole scroll, not only the query of its group of branches
      if (stopped[0]) {
        return;
      }
    }
  }

  /**
   * The unresolved issues (not hotspots) with a security impact of the main branches {@code mainBranchUuids}, by severity of that
   * impact. An issue is past its SLA when it was created before the cutoff of its severity in {@code slaCutoffs}, or before
   * {@code defaultSlaCutoff} for a severity that is not in it.
   * The branches are counted {@value #SECURITY_BRANCHES_PER_QUERY} at a time: a severity can so come back once per group of
   * branches, and its counts are to be added up, its oldest creation date the earliest of them.
   */
  public List<SecurityOpenIssuesCountDto> countOpenSecurityIssuesOfBranches(DbSession session, List<String> mainBranchUuids,
    Map<String, Long> slaCutoffs, long defaultSlaCutoff) {
    List<SecurityOpenIssuesCountDto> counts = new ArrayList<>();
    for (List<String> branches : Lists.partition(mainBranchUuids, SECURITY_BRANCHES_PER_QUERY)) {
      counts.addAll(mapper(session).countOpenSecurityIssuesOfBranches(branches, slaCutoffs, defaultSlaCutoff));
    }
    return counts;
  }

  /**
   * Issues (not hotspots) of the organization's main branches with one of the given resolutions, the most recently updated
   * first; only those of one project when {@code projectUuid} is set.
   */
  public List<AnalyticsIssueDto> selectExceptionsForOrganization(DbSession session, String organizationUuid, Collection<String> resolutions,
    @Nullable String projectUuid, Pagination pagination) {
    return mapper(session).selectExceptionsForOrganization(organizationUuid, resolutions, projectUuid, pagination);
  }

  public int countExceptionsForOrganization(DbSession session, String organizationUuid, Collection<String> resolutions,
    @Nullable String projectUuid) {
    return mapper(session).countExceptionsForOrganization(organizationUuid, resolutions, projectUuid);
  }

  /**
   * Accepted, false-positive and exception issues of the organization's main branches by resolution and expiry, the expiry being the group:
   * {@code NONE} without an expiry date, {@code EXPIRED}, {@code SOON} when it expires before {@code soon}, {@code LATER} otherwise.
   * Only those of the main branch of the project {@code projectUuid} when it is set.
   */
  public List<IssueGroupCountDto> countExceptionsByExpiryForOrganization(DbSession session, String organizationUuid,
    @Nullable String projectUuid, long now, long soon) {
    return mapper(session).countExceptionsByExpiryForOrganization(organizationUuid, projectUuid, now, soon);
  }

  /**
   * Security hotspots of the organization's main branches that still have to be reviewed; only those of the main branch of the
   * project {@code projectUuid} when it is set.
   */
  public int countHotspotsToReviewForOrganization(DbSession session, String organizationUuid, @Nullable String projectUuid) {
    return mapper(session).countHotspotsToReviewForOrganization(organizationUuid, projectUuid);
  }

  /**
   * Issues (not hotspots) of a branch first raised by the analyses processed in [{@code fromDate}, {@code toDate}), the most recent
   * first. No upper bound when {@code toDate} is null.
   */
  public List<AnalyticsIssueDto> selectIssuesCreatedOnBranch(DbSession session, String branchUuid, long fromDate, @Nullable Long toDate,
    Pagination pagination) {
    return mapper(session).selectIssuesCreatedOnBranch(branchUuid, fromDate, toDate, pagination);
  }

  public List<IssueGroupCountDto> countIssuesCreatedOnBranch(DbSession session, String branchUuid, long fromDate, @Nullable Long toDate) {
    return mapper(session).countIssuesCreatedOnBranch(branchUuid, fromDate, toDate);
  }

  /**
   * Issues (not hotspots) of a branch fixed or removed by an analysis dated in ({@code fromDate}, {@code toDate}], the most recent
   * first. Closed issues are deleted after the closed issues retention period.
   */
  public List<AnalyticsIssueDto> selectIssuesClosedOnBranch(DbSession session, String branchUuid, long fromDate, long toDate,
    Pagination pagination) {
    return mapper(session).selectIssuesClosedOnBranch(branchUuid, fromDate, toDate, pagination);
  }

  public List<IssueGroupCountDto> countIssuesClosedOnBranch(DbSession session, String branchUuid, long fromDate, long toDate) {
    return mapper(session).countIssuesClosedOnBranch(branchUuid, fromDate, toDate);
  }

  /**
   * Issues raised by the custom rules {@code ruleUuids} on the organization's main branches, by rule (the group), type, severity and
   * resolution; only on the main branch of the project {@code projectUuid} when it is set.
   * The issues are read by rule, so the cost follows the custom rules' issues and not every issue of the organization.
   */
  public List<IssueGroupCountDto> countCustomRuleIssuesForOrganization(DbSession session, String organizationUuid,
    @Nullable String projectUuid, Collection<String> ruleUuids) {
    // a rule's groups are all in the same partition, so the partitions' results never overlap
    return executeLargeInputs(ruleUuids,
      uuids -> mapper(session).countCustomRuleIssuesForOrganization(organizationUuid, projectUuid, uuids));
  }

  /**
   * Streams the rule, resolution, creation and close dates of the issues raised by custom rules on the organization's main branches
   * that were created or closed in [{@code fromDate}, {@code toDate}); only on the main branch of the project {@code projectUuid}
   * when it is set.
   */
  public void scrollCustomRuleIssuesForOrganization(DbSession session, String organizationUuid, @Nullable String projectUuid,
    long fromDate, long toDate, ResultHandler<AnalyticsIssueDto> handler) {
    mapper(session).scrollCustomRuleIssuesForOrganization(organizationUuid, projectUuid, fromDate, toDate, handler);
  }

  private static IssueMapper mapper(DbSession session) {
    return session.getMapper(IssueMapper.class);
  }

  public List<IssueDto> selectByBranch(DbSession dbSession, Set<String> issueKeysSnapshot, IssueQueryParams issueQueryParams) {
    return mapper(dbSession).selectByBranch(issueKeysSnapshot, issueQueryParams.getChangedSince());
  }

  public List<String> selectRecentlyClosedIssues(DbSession dbSession, IssueQueryParams issueQueryParams) {
    return mapper(dbSession).selectRecentlyClosedIssues(issueQueryParams);
  }

  /**
   * Returned results are unordered.
   */
  public List<String> selectIssueKeysByQuery(DbSession dbSession, IssueListQuery issueListQuery, Pagination pagination) {
    return mapper(dbSession).selectIssueKeysByQuery(issueListQuery, pagination);
  }

  public void updateIssueResolutionExpiryDate(DbSession dbSession, String issueKey, Long expiryDate) {
    mapper(dbSession).updateIssueResolutionExpiryDate(issueKey, expiryDate);
  }

}
