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

import { format, subDays } from 'date-fns';
import { getJSON } from '~sonar-aligned/helpers/request';
import { parseDate } from '../helpers/dates';
import { postJSON } from '../helpers/request';
import { RawIssuesResponse } from '../types/issues';
import { TaskStatuses } from '../types/tasks';
import { searchIssues } from './issues';
import {
  SECURITY_REMEDIATION_SLA_DAYS,
  formatSlaDaysParam,
  readStoredSlaDays,
} from './securitySla';

export { SECURITY_REMEDIATION_SLA_DAYS };

/*
 * The organization-wide reads are heavy on a large organization (they walk every issue or every analysis), and several
 * tabs and the PDF report ask for the same ones. A request still on its way is shared; a successful answer is reused
 * for a minute after it arrived; a failed one is dropped at once, so Retry asks the server again.
 */
const CACHE_TTL_MS = 60 * 1000;
/** A request still unanswered after this is no longer shared: the next caller asks the server again. */
const PENDING_LIMIT_MS = 5 * 60 * 1000;
const responseCache = new Map<string, { expires: number; promise: Promise<unknown> }>();

function cacheKey(url: string, data: Record<string, unknown>) {
  return `${url}?${JSON.stringify(
    Object.keys(data)
      .filter((name) => data[name] !== undefined)
      .sort()
      .map((name) => [name, data[name]]),
  )}`;
}

function cachedPromise<T>(key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = responseCache.get(key);
  if (hit?.expires !== undefined && hit.expires > now) {
    return hit.promise as Promise<T>;
  }
  responseCache.forEach((entry, entryKey) => {
    if (entry.expires <= now) {
      responseCache.delete(entryKey);
    }
  });
  const promise = load();
  // shared while it runs, so a slow request is not sent a second time; one that never answers is dropped in the end
  const entry = { expires: now + PENDING_LIMIT_MS, promise };
  responseCache.set(key, entry);
  promise.then(
    () => {
      entry.expires = Date.now() + CACHE_TTL_MS;
    },
    () => {
      if (responseCache.get(key) === entry) {
        responseCache.delete(key);
      }
    },
  );
  return promise;
}

function cachedGet<T>(url: string, data: Record<string, unknown>): Promise<T> {
  return cachedPromise(cacheKey(url, data), () => getJSON(url, data) as Promise<T>);
}

export type AnalyticsInterval = 'day' | 'week';
export type AnalysisTarget = 'MAIN' | 'BRANCH' | 'PULL_REQUEST' | 'UNKNOWN';

export interface StatusCounts {
  canceled: number;
  failed: number;
  success: number;
  total: number;
}

/** Durations are Compute Engine processing times of successful analyses, in milliseconds. */
export interface AnalysisStats extends StatusCounts {
  avgExecutionTimeMs?: number;
  avgQueueTimeMs?: number;
  medianExecutionTimeMs?: number;
  medianQueueTimeMs?: number;
  p90ExecutionTimeMs?: number;
  projects: number;
}

export interface TimelineBucket extends StatusCounts {
  /** First day of the bucket, yyyy-MM-dd. */
  date: string;
  medianExecutionTimeMs?: number;
  p90ExecutionTimeMs?: number;
}

export interface OrganizationActivity {
  analyses: AnalysisStats;
  period: { from: string; interval: AnalyticsInterval; timeZone: string; to: string };
  previous: { analyses: AnalysisStats; from: string; to: string };
  targets: Array<StatusCounts & { projects: number; target: AnalysisTarget }>;
  taskTypes: Array<StatusCounts & { type: string }>;
  timeline: TimelineBucket[];
  totalProjects: number;
}

export interface OrganizationQueue {
  inProgress: number;
  oldestPendingAgeMs?: number;
  oldestPendingAt?: string;
  pending: number;
}

export function getOrganizationActivity(data: {
  from: string;
  interval?: AnalyticsInterval;
  organization: string;
  /** Scopes the answer to one project of the organization, by key; every project when absent. */
  project?: string;
  timeZone?: string;
  to?: string;
}): Promise<OrganizationActivity> {
  return cachedGet('/api/analytics/activity', data);
}

export function getOrganizationQueue(
  organization: string,
  project?: string,
): Promise<OrganizationQueue> {
  return getJSON(
    '/api/analytics/queue',
    project === undefined ? { organization } : { organization, project },
  );
}

export interface AnalyticsPaging {
  pageIndex: number;
  pageSize: number;
  total: number;
}

export interface AnalyticsTask {
  /** Branch name or pull request id; missing when the branch was deleted since. */
  branch?: string;
  errorMessage?: string;
  executedAt?: string;
  executionTimeMs?: number;
  id: string;
  projectKey: string;
  projectName?: string;
  /** For a queued task, how long it has been waiting so far. */
  queueTimeMs?: number;
  startedAt?: string;
  status: string;
  submittedAt: string;
  target: AnalysisTarget;
  type: string;
}

export interface AnalyticsProjectActivity {
  analyses: number;
  avgExecutionTimeMs?: number;
  canceled: number;
  failed: number;
  key: string;
  lastAnalysisAt?: string;
  name?: string;
  success: number;
}

export type AnalyticsTaskSort = 'submittedAt' | 'executionTime' | 'queueTime';

interface PeriodRequest {
  from: string;
  organization: string;
  p?: number;
  /** Scopes the answer to one project of the organization, by key; every project when absent. */
  project?: string;
  ps?: number;
  timeZone?: string;
  to?: string;
}

export function getOrganizationTasks(
  data: PeriodRequest & { s?: AnalyticsTaskSort; statuses?: string; type?: string },
): Promise<{ paging: AnalyticsPaging; tasks: AnalyticsTask[] }> {
  return getJSON('/api/analytics/tasks', data);
}

export function getOrganizationQueuedTasks(data: {
  organization: string;
  p?: number;
  project?: string;
  ps?: number;
}): Promise<{ paging: AnalyticsPaging; tasks: AnalyticsTask[] }> {
  return getJSON('/api/analytics/queued_tasks', data);
}

export function getOrganizationProjectActivity(
  data: PeriodRequest & { analyzed?: boolean },
): Promise<{ paging: AnalyticsPaging; projects: AnalyticsProjectActivity[] }> {
  return getJSON('/api/analytics/projects', data);
}

/**
 * Background task status of every project of the organization that had a task, in one call. Not cached: a task in
 * progress or pending changes within the minute an answer would be kept.
 */
export function getProjectTaskStatuses(
  organization: string,
): Promise<{ projects: Array<{ key: string; status: TaskStatuses }> }> {
  return getJSON('/api/analytics/project_task_statuses', { organization });
}

/**
 * Unresolved issues on the main branch of every project of the organization, by type and severity, with the
 * estimated time to fix them.
 */
export function getProjectIssues(
  organization: string,
  includeHotspots = false,
): Promise<{
  projects: Array<{
    effortMinutes: number;
    issues: Partial<Record<string, Partial<Record<string, number>>>>;
    key: string;
  }>;
}> {
  return cachedGet('/api/analytics/project_issues', {
    organization,
    ...(includeHotspots ? { includeHotspots: true } : {}),
  });
}

/** Quality gate status of every project of the organization that has one, in one call. */
export function getProjectQualityGates(
  organization: string,
): Promise<{ projects: Array<{ key: string; status: 'OK' | 'ERROR' }> }> {
  return cachedGet('/api/analytics/project_quality_gates', { organization });
}

export interface RemediationFixes {
  /** Arithmetic mean of the fix durations. Missing when nothing was fixed. */
  averageTimeToFixMs?: number;
  fixed: number;
  fixedWithinSla: number;
  /** Missing when nothing was fixed. */
  medianTimeToFixMs?: number;
}

export interface SecurityRemediation {
  /** Fixes before this day are incomplete: closed issues are deleted after retentionDays. */
  completeFrom: string;
  period: OrganizationActivity['period'];
  previous: RemediationFixes & {
    complete: boolean;
    from: string;
    to: string;
  };
  retentionDays: number;
  severities: Array<
    RemediationFixes & {
      oldestOpenAgeMs?: number;
      open: number;
      openPastSla: number;
      severity: string;
      slaDays: number;
    }
  >;
  timeline: Array<RemediationFixes & { date: string }>;
  totals: RemediationFixes & { open: number; openPastSla: number };
}

const UNKNOWN_SEVERITY_SLA_DAYS = 365;

export async function getSecurityRemediation(data: {
  from: string;
  interval?: AnalyticsInterval;
  organization: string;
  /** Scopes the answer to one project of the organization, by key; every project when absent. */
  project?: string;
  /**
   * Days per severity, overriding the defaults. When absent, the SLA saved for the organization is used, and when
   * that is absent too the server defaults apply. Passed as `BLOCKER:30,HIGH:30,...`.
   */
  slaDays?: Record<string, number>;
  timeZone?: string;
  to?: string;
}): Promise<SecurityRemediation> {
  const url = '/api/analytics/security_remediation';
  const { slaDays: slaDaysArg, ...request } = data;
  const { organization, project } = data;
  // an explicit map wins; otherwise the SLA this browser saved for the organization
  const slaDays = slaDaysArg ?? readStoredSlaDays(organization);
  /*
   * Two parts in parallel: fixes still come from security_remediation (needs close dates and TTF). Open counts come from
   * issues/search facets instead of the costly DB open scan on that same WS — same figures, much faster cold load. Open
   * does not depend on the period and is cached apart; a change of period reuses it, a change of SLA does not. Read from
   * the cache, open can be up to a minute older than the fixes.
   */
  const [fixes, open] = await Promise.all([
    cachedGet<Omit<SecurityRemediation, 'severities' | 'totals'> & SecurityRemediationPart>(url, {
      ...request,
      include: 'fixes',
      ...(slaDays === undefined ? {} : { slaDays: formatSlaDaysParam(slaDays) }),
    }),
    getSecurityRemediationOpen({ organization, project, slaDays }),
  ]);
  const openBySeverity = new Map(open.severities.map((severity) => [severity.severity, severity]));
  const fixedSeverities = new Set(fixes.severities.map(({ severity }) => severity));
  return {
    ...fixes,
    severities: [
      ...fixes.severities,
      // a severity only seen among the open issues, after those of the SLA
      ...open.severities.filter(({ severity }) => !fixedSeverities.has(severity)),
    ].map((severity) => ({
      ...ZERO_FIXES,
      open: 0,
      openPastSla: 0,
      ...severity,
      ...openBySeverity.get(severity.severity),
    })) as SecurityRemediation['severities'],
    totals: { ...ZERO_FIXES, ...fixes.totals, ...open.totals } as SecurityRemediation['totals'],
  };
}

/** One of the two parts of the answer: each severity and the totals have only that part's fields. */
interface SecurityRemediationPart {
  severities: Array<Partial<SecurityRemediation['severities'][number]> & { severity: string }>;
  totals: Partial<SecurityRemediation['totals']>;
}

const ZERO_FIXES = { fixed: 0, fixedWithinSla: 0 };

function facetValues(response: RawIssuesResponse, property: string) {
  return response.facets.find((facet) => facet.property === property)?.values ?? [];
}

/**
 * Open security issues and how many are past their SLA, via issues/search (same shape as include=open on
 * security_remediation). Uses the same issueStatuses / yyyy-MM-dd date filters as the rest of Risk analytics so the
 * search WS accepts them; main branch is the search default.
 */
function getSecurityRemediationOpen(data: {
  organization: string;
  project?: string;
  /** Absent when the defaults apply; left out of the cache key so a period change still reuses the open counts. */
  slaDays?: Record<string, number>;
}): Promise<SecurityRemediationPart> {
  return cachedPromise(cacheKey('/api/analytics/security_remediation.open', data), () =>
    loadSecurityRemediationOpen(data),
  );
}

async function loadSecurityRemediationOpen(data: {
  organization: string;
  project?: string;
  slaDays?: Record<string, number>;
}): Promise<SecurityRemediationPart> {
  const now = new Date();
  const nowMs = now.getTime();
  const scope = data.project === undefined ? {} : { projects: data.project };
  const base = {
    organization: data.organization,
    ...scope,
    // same open filter as the Security Remediation table links and the Risk age matrix
    issueStatuses: 'OPEN,CONFIRMED',
    impactSoftwareQualities: 'SECURITY',
    ps: 1,
  };

  // saved days override the defaults; a severity left out of a partial map keeps its default
  const slaBySeverity = { ...SECURITY_REMEDIATION_SLA_DAYS, ...data.slaDays };
  // one facets call for open by severity; one per distinct SLA cutoff for past-SLA by severity
  const slaCutoffs = new Map<number, string>();
  Object.values(slaBySeverity).forEach((days) => {
    slaCutoffs.set(days, format(subDays(now, days), 'yyyy-MM-dd'));
  });
  // unknown severities use the most lenient cutoff (same as the server aggregator's defaultOpenSlaCutoff)
  slaCutoffs.set(
    UNKNOWN_SEVERITY_SLA_DAYS,
    format(subDays(now, UNKNOWN_SEVERITY_SLA_DAYS), 'yyyy-MM-dd'),
  );

  const [openResponse, ...pastResponses] = await Promise.all([
    searchIssues({ ...base, facets: 'impactSeverities' }),
    ...[...slaCutoffs.entries()].map(([, createdBefore]) =>
      searchIssues({ ...base, facets: 'impactSeverities', createdBefore }),
    ),
  ]);
  const openCounts = new Map(
    facetValues(openResponse, 'impactSeverities').map(({ val, count }) => [val, count]),
  );
  const pastByDays = new Map(
    [...slaCutoffs.keys()].map((days, index) => [
      days,
      new Map(
        facetValues(pastResponses[index], 'impactSeverities').map(({ val, count }) => [val, count]),
      ),
    ]),
  );

  // severities of the SLA first (stable order), then any other severity seen among open issues
  const severities = [
    ...Object.keys(slaBySeverity),
    ...[...openCounts.keys()].filter((severity) => !(severity in slaBySeverity)),
  ];

  const oldestAges = await Promise.all(
    severities.map(async (severity) => {
      if ((openCounts.get(severity) ?? 0) === 0) {
        return [severity, undefined] as const;
      }
      const response = await searchIssues({
        ...base,
        impactSeverities: severity,
        s: 'CREATION_DATE',
        asc: 'true',
      });
      const created = response.issues[0]?.creationDate;
      if (created === undefined) {
        return [severity, undefined] as const;
      }
      return [severity, Math.max(0, nowMs - parseDate(created).getTime())] as const;
    }),
  );
  const oldestBySeverity = new Map(oldestAges);

  let totalOpen = 0;
  let totalPastSla = 0;
  const rows = severities.map((severity) => {
    const slaDays = slaBySeverity[severity] ?? UNKNOWN_SEVERITY_SLA_DAYS;
    const open = openCounts.get(severity) ?? 0;
    const pastSla = pastByDays.get(slaDays)?.get(severity) ?? 0;
    totalOpen += open;
    totalPastSla += pastSla;
    return {
      severity,
      slaDays,
      open,
      openPastSla: pastSla,
      oldestOpenAgeMs: oldestBySeverity.get(severity),
    };
  });

  return {
    severities: rows,
    totals: { open: totalOpen, openPastSla: totalPastSla },
  };
}

export interface QualityTrendPoint {
  // acceptedIssues, bySeverity, byType and falsePositiveIssues are missing from servers older than the governance reports.
  acceptedIssues?: number;
  blockerIssues: number;
  /** Open issues by severity, BLOCKER to INFO. */
  bySeverity?: Record<string, number>;
  /** Open issues by type, security hotspots to review included. */
  byType?: Record<string, number>;
  /** First day of the bucket, yyyy-MM-dd. */
  date: string;
  failed: number;
  falsePositiveIssues?: number;
  openIssues: number;
  passed: number;
  projects: number;
  /** Estimated time to fix every open issue. */
  remediationEffortMinutes: number;
  vulnerabilities: number;
}

export function getQualityTrend(data: {
  from: string;
  interval?: AnalyticsInterval;
  organization: string;
  /** Scopes the answer to one project of the organization, by key; every project when absent. */
  project?: string;
  timeZone?: string;
  to?: string;
}): Promise<{ period: OrganizationActivity['period']; timeline: QualityTrendPoint[] }> {
  return cachedGet('/api/analytics/quality_trend', data);
}

export interface ResolutionCounts {
  accepted: number;
  falsePositive: number;
  fixed: number;
  introduced: number;
  removed: number;
  reopened: number;
}

export interface IssueResolutions {
  /** Fixed and removed counts before this day are incomplete: closed issues are deleted after retentionDays. */
  completeFrom: string;
  period: OrganizationActivity['period'];
  retentionDays: number;
  timeline: Array<ResolutionCounts & { date: string }>;
  totals: ResolutionCounts & { fixedByAnalysis: number; netChange: number; resolved: number };
}

export function getIssueResolutions(data: {
  from: string;
  interval?: AnalyticsInterval;
  organization: string;
  /** Scopes the answer to one project of the organization, by key; every project when absent. */
  project?: string;
  timeZone?: string;
  to?: string;
}): Promise<IssueResolutions> {
  return cachedGet('/api/analytics/issue_resolutions', data);
}

/** Counts by type, then severity. */
export type TypeSeverityCounts = Partial<Record<string, Partial<Record<string, number>>>>;

export interface AnalyticsUser {
  active?: boolean;
  login: string;
  name?: string;
}

export interface AnalyticsIssue {
  closedAt?: string;
  createdAt?: string;
  filePath?: string;
  issueKey: string;
  line?: number;
  projectKey: string;
  projectName?: string;
  resolution?: string;
  rule: string;
  ruleName?: string;
  severity?: string;
  status?: string;
  type?: string;
}

export interface GovernedException extends AnalyticsIssue {
  comments: number;
  expired: boolean;
  expiresAt?: string;
  issueStatus: 'ACCEPTED' | 'FALSE_POSITIVE' | 'EXCEPTION';
  markedAt?: string;
  markedBy?: AnalyticsUser;
  rationale?: {
    date?: string;
    source: 'EXCEPTION_REASON' | 'COMMENT';
    text?: string;
    user?: AnalyticsUser;
  };
}

export interface ExceptionSummary {
  accepted: number;
  exception?: number;
  expired: number;
  expiringSoon: number;
  falsePositive: number;
  hotspotsToReview: number;
  soonDays: number;
  withoutExpiry: number;
}

export function getExceptions(data: {
  organization: string;
  p?: number;
  project?: string;
  ps?: number;
  soonDays?: number;
  statuses?: string;
}): Promise<{
  exceptions: GovernedException[];
  paging: AnalyticsPaging;
  summary: ExceptionSummary;
}> {
  return getJSON('/api/analytics/exceptions', data);
}

export type AuditAction =
  | 'ACCEPTED'
  | 'FALSE_POSITIVE'
  | 'FIXED'
  | 'REMOVED'
  | 'SAFE'
  | 'ACKNOWLEDGED'
  | 'REOPENED'
  | 'STATUS_CHANGED'
  | 'SEVERITY_CHANGED'
  | 'COMMENTED'
  | 'EXCEPTION_REASON'
  | 'OTHER';

export interface AuditChange {
  action: AuditAction;
  date: string;
  filePath?: string;
  from?: string;
  id: string;
  issueKey: string;
  /** The issue message, when the issue still has one. */
  message?: string;
  projectKey: string;
  projectName?: string;
  /** Missing when the rule of the issue no longer exists. */
  rule?: string;
  ruleName?: string;
  severity?: string;
  text?: string;
  to?: string;
  type?: string;
  /** Missing when the analysis made the change. */
  user?: AnalyticsUser;
}

export interface AuditUserActivity {
  /** Counts by lower-case action. */
  actions: Partial<Record<string, number>>;
  /** Missing for the changes made by the analysis. */
  login?: string;
  name?: string;
  total: number;
}

export interface AuditRequest {
  categories?: string;
  from: string;
  includeAnalysisChanges?: boolean;
  organization: string;
  p?: number;
  project?: string;
  ps?: number;
  timeZone?: string;
  to?: string;
  user?: string;
}

export function getIssueAudit(data: AuditRequest): Promise<{
  changes: AuditChange[];
  paging: AnalyticsPaging;
  period: { from: string; timeZone: string; to: string };
  users: AuditUserActivity[];
}> {
  return getJSON('/api/analytics/issue_audit', data);
}

/** Issues counted by the scan comparison; the issues themselves are listed page by page. */
export interface ScanIssueCounts {
  byType: TypeSeverityCounts;
  open: number;
  total: number;
}

export interface ScanChange {
  date: string;
  filePath?: string;
  from?: string;
  issueKey: string;
  outcome?: 'ACCEPTED' | 'FALSE_POSITIVE' | 'REOPENED';
  rule: string;
  ruleName?: string;
  severity?: string;
  to?: string;
  type?: string;
  user?: AnalyticsUser;
}

export interface ScanAnalysis {
  date: string;
  key: string;
  projectVersion?: string;
}

export interface ScanComparison {
  analysis: ScanAnalysis;
  base: ScanAnalysis;
  exceptionChanges: { accepted: number; falsePositive: number; reopened: number };
  measures: Array<{
    analysis?: number | string;
    base?: number | string;
    change?: number;
    metric: string;
  }>;
  newIssues: ScanIssueCounts;
  project: { key: string; name: string };
  remediated: ScanIssueCounts & { complete: boolean; retentionDays: number };
  severityChanges: {
    /** Counted by the severity each issue ended with; missing from older servers. */
    bySeverity?: Partial<Record<string, number>>;
    lowered: number;
    raised: number;
    total: number;
  };
}

export interface ScanComparisonRequest {
  analysis?: string;
  baseAnalysis: string;
  organization: string;
  project: string;
}

/** Serves both the summary of a scan comparison and each of its paged lists. */
const SCAN_COMPARISON_URL = '/api/analytics/scan_comparison';

export function getScanComparison(data: ScanComparisonRequest): Promise<ScanComparison> {
  return getJSON(SCAN_COMPARISON_URL, data);
}

export enum ScanList {
  New = 'new',
  Remediated = 'remediated',
  SeverityChanges = 'severity_changes',
  ExceptionChanges = 'exception_changes',
}

/** One page of the new or remediated issues of a scan comparison. */
export function getScanComparisonIssues(
  data: ScanComparisonRequest & {
    list: ScanList.New | ScanList.Remediated;
    p?: number;
    ps?: number;
  },
): Promise<{ issues: AnalyticsIssue[]; paging: AnalyticsPaging }> {
  return getJSON(SCAN_COMPARISON_URL, data);
}

/** One page of the severity or exception changes of a scan comparison. */
export function getScanComparisonChanges(
  data: ScanComparisonRequest & {
    list: ScanList.SeverityChanges | ScanList.ExceptionChanges;
    p?: number;
    ps?: number;
  },
): Promise<{ changes: ScanChange[]; paging: AnalyticsPaging }> {
  return getJSON(SCAN_COMPARISON_URL, data);
}

export interface CustomRuleStats {
  closed: number;
  createdAt?: string;
  /** Share of the rule's issues accepted or marked as false positive; missing without issues. */
  dismissalRate?: number;
  introduced: number;
  issues: {
    accepted: number;
    falsePositive: number;
    fixed: number;
    open: number;
    openBySeverity: Partial<Record<string, number>>;
    total: number;
  };
  key: string;
  language?: string;
  name?: string;
  severity?: string;
  status?: string;
  template: string;
  timeline: Array<{ closed: number; date: string; introduced: number }>;
  type?: string;
}

type CustomRuleCounts = Omit<CustomRuleStats, 'closed' | 'introduced' | 'timeline'>;
type CustomRuleTimeline = Pick<CustomRuleStats, 'closed' | 'introduced' | 'key' | 'timeline'>;

/**
 * The custom rules with their issues, and what they raised and closed over the period. The issue counts do not depend on the
 * period and are the costly part, so they are asked apart and cached: a change of period only asks for the timeline again.
 * Read from the cache, the counts can be up to the cache's lifetime (a minute) older than the timeline.
 */
export async function getCustomRules(data: {
  from: string;
  interval?: AnalyticsInterval;
  organization: string;
  /** Scopes the answer to one project of the organization, by key; every project when absent. */
  project?: string;
  timeZone?: string;
  to?: string;
}): Promise<{ period: OrganizationActivity['period']; rules: CustomRuleStats[] }> {
  const { organization, project } = data;
  const [counts, timelines] = await Promise.all([
    cachedGet<{ rules: CustomRuleCounts[] }>('/api/analytics/custom_rules', {
      include: 'counts',
      organization,
      project,
    }),
    getJSON('/api/analytics/custom_rules', { ...data, include: 'timeline' }) as Promise<{
      period: OrganizationActivity['period'];
      rules: CustomRuleTimeline[];
    }>,
  ]);
  const byKey = new Map(timelines.rules.map((rule) => [rule.key, rule]));
  // a rule without issues in the period still gets every bucket of it, at zero
  const empty = (timelines.rules[0]?.timeline ?? []).map(({ date }) => ({
    closed: 0,
    date,
    introduced: 0,
  }));
  return {
    period: timelines.period,
    rules: counts.rules.map((rule) => ({
      closed: 0,
      introduced: 0,
      timeline: empty,
      ...rule,
      ...byKey.get(rule.key),
    })),
  };
}

/** The signals the organization health score is made of, in the order they are shown. */
export const HEALTH_SIGNALS = [
  'qualityGates',
  'security',
  'velocity',
  'reliability',
  'freshness',
] as const;
export type HealthSignal = (typeof HEALTH_SIGNALS)[number];
/** Whole percentages, one per signal, that add up to 100. */
export type HealthWeightValues = Record<HealthSignal, number>;

export interface HealthWeights {
  /** False while the organization uses the defaults. */
  custom: boolean;
  defaults: HealthWeightValues;
  weights: HealthWeightValues;
}

export function getHealthWeights(organization: string): Promise<HealthWeights> {
  return getJSON('/api/analytics/health_weights', { organization });
}

export function setHealthWeights(
  organization: string,
  weights: HealthWeightValues,
): Promise<HealthWeights> {
  return postJSON('/api/analytics/set_health_weights', { organization, ...weights });
}

export function resetHealthWeights(organization: string): Promise<HealthWeights> {
  return postJSON('/api/analytics/set_health_weights', { organization, reset: true });
}
