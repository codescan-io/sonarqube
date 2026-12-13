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
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import javax.annotation.Nullable;
import org.apache.ibatis.session.ResultHandler;
import org.sonar.core.issue.FieldDiffs;
import org.sonar.core.util.UuidFactory;
import org.sonar.db.Dao;
import org.sonar.db.DbSession;
import org.sonar.db.Pagination;

import static java.util.Collections.singletonList;
import static org.sonar.db.DatabaseUtils.executeLargeInputs;
import static org.sonar.db.DatabaseUtils.executeLargeInputsWithoutOutput;
import static org.sonar.db.DatabaseUtils.executeLargeUpdates;

public class IssueChangeDao implements Dao {

  /** Main branches whose changes each audit summary query reads. */
  static final int AUDIT_BRANCHES_PER_QUERY = 50;

  private static final long CREATED_AT_MARGIN_MS = 24L * 60 * 60 * 1000;

  /**
   * Leaves room in the 40-character uuid column for the row number the SQL appends. The row number restarts per
   * statement and {@code executeLargeInputs} caps a partition at 1,000 keys, so it is at most 4 digits: 30 + 4
   * of 40. Raising the partition size past 9,999 would need this lowered to match.
   */
  private static final int PREFIX_LENGTH = 30;

  /**
   * Writes the diff rows of a bulk transition, one statement per partition instead of one per issue. Must run
   * before the issues are updated: the diff records the status they are moving away from.
   */
  public void insertTransitionDiffs(DbSession session, Collection<String> keys, String resolution,
    String issueStatus, String branchUuid, @Nullable String changeAuthor, long now, UuidFactory uuidFactory) {
    executeLargeInputsWithoutOutput(keys, partition -> mapper(session).insertTransitionDiffs(partition, resolution,
      issueStatus, branchUuid, changeAuthor, now, rowKeyPrefix(uuidFactory)));
  }

  /** Writes one comment row per transitioned issue, under the same predicate and partitioning as the diffs. */
  public void insertTransitionComments(DbSession session, Collection<String> keys, String comment,
    String branchUuid, @Nullable String changeAuthor, long now, UuidFactory uuidFactory) {
    insertTransitionRows(session, keys, IssueChangeDto.TYPE_COMMENT, comment, branchUuid, changeAuthor, now,
      uuidFactory);
  }

  /** Writes one exception reason row per transitioned issue, under the same predicate and partitioning as the diffs. */
  public void insertTransitionExceptionReasons(DbSession session, Collection<String> keys, String exceptionReason,
    String branchUuid, @Nullable String changeAuthor, long now, UuidFactory uuidFactory) {
    insertTransitionRows(session, keys, IssueChangeDto.TYPE_EXCEPTION_REASON, exceptionReason, branchUuid,
      changeAuthor, now, uuidFactory);
  }

  private void insertTransitionRows(DbSession session, Collection<String> keys, String changeType, String text,
    String branchUuid, @Nullable String changeAuthor, long now, UuidFactory uuidFactory) {
    executeLargeInputsWithoutOutput(keys, partition -> mapper(session).insertTransitionComments(partition, changeType,
      text, branchUuid, changeAuthor, now, rowKeyPrefix(uuidFactory), rowKeyPrefix(uuidFactory)));
  }

  /**
   * CodeScan: the diff rows of a proliferated marking. As {@link #insertTransitionDiffs}, but the candidate
   * statuses are the caller's and the rows are dated when the user made the marking, not when this ran.
   * <p>
   * The query's {@code resolution} and {@code issueStatus} carry the marking; its keys are replaced per partition.
   */
  public void insertProliferationDiffs(DbSession session, ProliferationChangeQuery query, UuidFactory uuidFactory) {
    executeLargeInputsWithoutOutput(query.getKeys(), partition -> mapper(session)
      .insertProliferationDiffs(query.forPartition(partition, rowKeyPrefix(uuidFactory), null)));
  }

  /**
   * CodeScan: one comment - or Exception reason - row per proliferated issue, in one statement per partition.
   * <p>
   * The query's {@code comment} and {@code changeType} carry the row; its keys are replaced per partition.
   */
  public void insertProliferationComments(DbSession session, ProliferationChangeQuery query,
    UuidFactory uuidFactory) {
    executeLargeInputsWithoutOutput(query.getKeys(), partition -> mapper(session)
      .insertProliferationComments(query.forPartition(partition, rowKeyPrefix(uuidFactory),
        rowKeyPrefix(uuidFactory))));
  }

  /**
   * A per-statement prefix the SQL completes with a row number, because no uuid function is available on every
   * supported dialect. Hyphens are dropped and the tail is kept so the result fits the 40-character uuid column
   * and still varies under {@link org.sonar.core.util.SequenceUuidFactory}, whose uuids differ only at the end.
   */
  private static String rowKeyPrefix(UuidFactory uuidFactory) {
    String compact = uuidFactory.create().replace("-", "");
    return compact.length() <= PREFIX_LENGTH ? compact : compact.substring(compact.length() - PREFIX_LENGTH);
  }

  public List<FieldDiffs> selectChangelogByIssue(DbSession session, String issueKey) {
    return selectByTypeAndIssueKeys(session, singletonList(issueKey), IssueChangeDto.TYPE_FIELD_CHANGE)
      .stream()
      .map(IssueChangeDto::toFieldDiffs)
      .toList();
  }

  public List<IssueChangeDto> selectByTypeAndIssueKeys(DbSession session, Collection<String> issueKeys, String changeType) {
    return executeLargeInputs(issueKeys, issueKeys1 -> mapper(session).selectByIssuesAndType(issueKeys1, changeType));
  }

  public List<IssueChangeDto> selectByIssueKeys(DbSession session, Collection<String> issueKeys) {
    return executeLargeInputs(issueKeys, issueKeys1 -> mapper(session).selectByIssues(issueKeys1));
  }

  public Optional<IssueChangeDto> selectByKey(DbSession session, String key) {
    return Optional.ofNullable(mapper(session).selectByKey(key));
  }

  public Optional<IssueChangeDto> selectCommentByKey(DbSession session, String commentKey) {
    return Optional.ofNullable(mapper(session).selectByKeyAndType(commentKey, IssueChangeDto.TYPE_COMMENT));
  }

  public void scrollDiffChangesOfIssues(DbSession dbSession, Collection<String> issueKeys, ResultHandler<IssueChangeDto> handler) {
    if (issueKeys.isEmpty()) {
      return;
    }

    executeLargeInputsWithoutOutput(issueKeys, issueKeySubList -> mapper(dbSession).scrollDiffChangesOfIssues(issueKeySubList, handler));
  }

  public void insert(DbSession session, IssueChangeDto change) {
    mapper(session).insert(change);
  }

  public boolean deleteByKey(DbSession session, String key) {
    IssueChangeMapper mapper = mapper(session);
    int count = mapper.delete(key);
    session.commit();
    return count == 1;
  }

  public void deleteByUuids(DbSession session, Set<String> uuids) {
    IssueChangeMapper mapper = mapper(session);
    executeLargeUpdates(uuids, mapper::deleteByUuids);
  }

  public boolean update(DbSession dbSession, IssueChangeDto change) {
    int count = mapper(dbSession).update(change);
    return count == 1;
  }

  /** Changes of the organization's main branch issues and hotspots that the query selects, the most recent first. */
  public List<IssueAuditChangeDto> selectAuditChangesForOrganization(DbSession dbSession, IssueAuditQuery query, Pagination pagination) {
    return mapper(dbSession).selectAuditChangesForOrganization(query, pagination);
  }

  /**
   * Streams the type, data and author of every change of the query, in no order: the other fields are left null.
   * {@code mainBranchUuids} are the main branches the query covers, those of its organization or of its project; they are read
   * {@value #AUDIT_BRANCHES_PER_QUERY} at a time, so that no single query covers a whole organization.
   */
  public void scrollAuditChangesOfBranches(DbSession dbSession, IssueAuditQuery query, List<String> mainBranchUuids,
    ResultHandler<IssueAuditChangeDto> handler) {
    boolean[] stopped = {false};
    ResultHandler<IssueAuditChangeDto> stopping = context -> {
      handler.handleResult(context);
      stopped[0] = context.isStopped();
    };
    for (List<String> branches : Lists.partition(mainBranchUuids, AUDIT_BRANCHES_PER_QUERY)) {
      mapper(dbSession).scrollAuditChangesOfBranches(query, branches, stopping);
      // a handler that stops ends the whole scroll, not only the query of its group of branches
      if (stopped[0]) {
        return;
      }
    }
  }

  /** Changes of the resolution or severity of the issues (not hotspots) of a branch made in ({@code fromDate}, {@code toDate}], oldest first. */
  public List<IssueAuditChangeDto> selectResolutionAndSeverityChangesOnBranch(DbSession dbSession, String branchUuid, long fromDate,
    long toDate) {
    return mapper(dbSession).selectResolutionAndSeverityChangesOnBranch(branchUuid, fromDate, toDate, fromDate - CREATED_AT_MARGIN_MS);
  }

  private static IssueChangeMapper mapper(DbSession session) {
    return session.getMapper(IssueChangeMapper.class);
  }

  /**
   * Streams the changelog entries of the organization's main branch issues made in [{@code fromDate}, {@code toDate}) that touched
   * the resolution. Entries of closed issues disappear with them, after the closed issues retention period.
   * <p>
   * The date of a change cannot be indexed, as it falls back to the row creation date, so the rows are first narrowed down
   * by creation date, which is indexed. A row is never created before the change it records (changes copied from another
   * branch get the date of the copy), so this keeps every change of the period; the margin covers a scanner clock ahead of
   * the server's.
   * <p>
   * Only the changes of the issues of the main branch of the project {@code projectUuid} when it is set.
   */
  public void scrollResolutionChangesForOrganization(DbSession dbSession, String organizationUuid, @Nullable String projectUuid,
    long fromDate, long toDate, ResultHandler<IssueResolutionChangeDto> handler) {
    dbSession.getMapper(IssueChangeMapper.class).scrollResolutionChangesForOrganization(organizationUuid, projectUuid, fromDate, toDate,
      fromDate - CREATED_AT_MARGIN_MS, handler);
  }
}
