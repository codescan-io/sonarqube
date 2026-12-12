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

import { differenceInCalendarDays, endOfDay, startOfDay, subDays } from 'date-fns';
import { range } from 'lodash';
import {
  getProjectIssues,
  getProjectQualityGates,
  getProjectTaskStatuses,
} from '../../api/analytics';
import { searchProjects } from '../../api/components';
import { parseDate } from '../../helpers/dates';
import { TaskStatuses } from '../../types/tasks';
import { Organization } from '../../types/types';

/**
 * Analytics follows the same audience as the organization Administration tab:
 * organization admins and Super Admins, who both get the organization 'admin' action.
 */
export function canViewAnalytics(organization?: Organization) {
  return organization?.actions?.admin === true;
}

export const ISSUE_TYPES = ['BUG', 'CODE_SMELL', 'VULNERABILITY'] as const;
export type AnalyticsIssueType = (typeof ISSUE_TYPES)[number];

export const SEVERITIES = ['BLOCKER', 'CRITICAL', 'MAJOR', 'MINOR', 'INFO'] as const;
export type AnalyticsSeverity = (typeof SEVERITIES)[number];

export enum AnalysisStatus {
  Passed = 'passed',
  Failed = 'failed',
  NotAvailable = 'not_available',
}

export interface AnalyticsProject {
  analysisDate?: string;
  key: string;
  name: string;
  status: AnalysisStatus;
  /** Project tags, which organizations use for teams, business units or products. */
  tags: string[];
}

/** The team of projects that have no tag. */
export const UNTAGGED = '__untagged';

export type SeverityCounts = Record<AnalyticsSeverity, number>;
/** Open issues of one project, by type then severity. */
export type IssueMatrix = Record<AnalyticsIssueType, SeverityCounts>;

export interface IssueFilters {
  severity?: AnalyticsSeverity;
  type?: AnalyticsIssueType;
}

export enum DatePreset {
  AnyTime = 'any',
  Last7Days = '7',
  Last30Days = '30',
  Last90Days = '90',
  Custom = 'custom',
}

export interface DateRange {
  from?: Date;
  to?: Date;
}

// api/components/search_projects accepts up to 500 projects per page.
const PROJECTS_PAGE_SIZE = 500;
// Pages of api/components/search_projects requested at the same time.
const PROJECTS_PAGE_CONCURRENCY = 4;

export async function fetchOrganizationProjects(organization: string, project?: string) {
  const fetchPage = (page: number) =>
    searchProjects({
      organization,
      f: 'analysisDate',
      // scoped to one project, only the projects matching its key are asked for: one short page, not the whole list
      filter: project === undefined ? undefined : `query = "${project.replace(/"/g, '')}"`,
      p: page,
      ps: PROJECTS_PAGE_SIZE,
    });

  // The quality gates come in one call, next to the first page of projects.
  const [firstPage, qualityGates] = await Promise.all([
    fetchPage(1),
    getProjectQualityGates(organization),
  ]);
  const total = firstPage.paging.total;
  // The other pages a few at a time, so a large organization does not flood the server.
  const pages = await chunkPages(range(2, Math.ceil(total / PROJECTS_PAGE_SIZE) + 1)).reduce(
    async (previous, batch) => [...(await previous), ...(await Promise.all(batch.map(fetchPage)))],
    Promise.resolve([firstPage]),
  );

  const statuses: Record<string, AnalysisStatus> = {};
  qualityGates.projects.forEach(({ key, status }) => {
    statuses[key] = status === 'OK' ? AnalysisStatus.Passed : AnalysisStatus.Failed;
  });
  const projects: AnalyticsProject[] = pages
    .flatMap(({ components }) => components)
    // the key query also matches other keys and names containing it
    .filter(({ key }) => project === undefined || key === project)
    .map(({ analysisDate, key, name, tags }) => ({
      analysisDate,
      key,
      name,
      status: statuses[key] ?? AnalysisStatus.NotAvailable,
      tags: tags ?? [],
    }));
  return { projects, total: project === undefined ? total : projects.length };
}

function chunkPages(pages: number[]) {
  const batches: number[][] = [];
  for (let i = 0; i < pages.length; i += PROJECTS_PAGE_CONCURRENCY) {
    batches.push(pages.slice(i, i + PROJECTS_PAGE_CONCURRENCY));
  }
  return batches;
}

function emptyMatrix(): IssueMatrix {
  const severities = () => ({ BLOCKER: 0, CRITICAL: 0, MAJOR: 0, MINOR: 0, INFO: 0 });
  return { BUG: severities(), CODE_SMELL: severities(), VULNERABILITY: severities() };
}

/**
 * Open issues of every project, split by type and severity, and the estimated time to fix them, from
 * one server call. The type and severity filters are then applied in the browser without asking the
 * server again.
 */
export async function fetchIssueMatrices(organization: string, projectKeys: string[]) {
  const matrices: Record<string, IssueMatrix> = {};
  const effortMinutes: Record<string, number> = {};
  projectKeys.forEach((key) => {
    matrices[key] = emptyMatrix();
  });

  // Without hotspots: the server adds the effort of every type it counts into effortMinutes, and hotspot effort is not
  // remediation time.
  const { projects } = await getProjectIssues(organization);
  projects.forEach(({ effortMinutes: effort, issues, key }) => {
    const matrix = matrices[key];
    if (!matrix) {
      return;
    }
    effortMinutes[key] = effort;
    ISSUE_TYPES.forEach((type) => {
      SEVERITIES.forEach((severity) => {
        matrix[type][severity] = issues[type]?.[severity] ?? 0;
      });
    });
  });
  return { effortMinutes, matrices };
}

/** Open issues in a matrix that match the type and severity filters. */
export function countIssues(matrix: IssueMatrix | undefined, filters: IssueFilters) {
  if (!matrix) {
    return 0;
  }
  return ISSUE_TYPES.filter((type) => !filters.type || filters.type === type).reduce(
    (sum, type) =>
      sum +
      SEVERITIES.filter((severity) => !filters.severity || filters.severity === severity).reduce(
        (typeSum, severity) => typeSum + matrix[type][severity],
        0,
      ),
    0,
  );
}

/**
 * The most recent background task state of each project, from one server call: a queued task
 * (in progress first, then pending) wins over the last executed one. Projects with no task at
 * all are left out.
 */
export async function fetchBackgroundTaskStatuses(organization: string, projectKeys: string[]) {
  const listed = new Set(projectKeys);
  const { projects } = await getProjectTaskStatuses(organization);
  const statuses: Record<string, TaskStatuses> = {};
  projects
    .filter(({ key }) => listed.has(key))
    .forEach(({ key, status }) => {
      statuses[key] = status;
    });
  return statuses;
}

export function getDateBounds(preset: DatePreset, range: DateRange, now: Date): DateRange {
  if (preset === DatePreset.Custom) {
    return range;
  }
  if (preset === DatePreset.AnyTime) {
    return {};
  }
  return { from: startOfDay(subDays(now, Number(preset) - 1)) };
}

export enum RecencyBucket {
  Week = 'week',
  Month = 'month',
  Quarter = 'quarter',
  Older = 'older',
  Never = 'never',
}

export const RECENCY_BUCKETS = [
  RecencyBucket.Week,
  RecencyBucket.Month,
  RecencyBucket.Quarter,
  RecencyBucket.Older,
  RecencyBucket.Never,
];

export function getRecencyBucket(analysisDate: string | undefined, now: Date) {
  if (!analysisDate) {
    return RecencyBucket.Never;
  }
  const age = differenceInCalendarDays(now, parseDate(analysisDate));
  if (age <= 7) {
    return RecencyBucket.Week;
  }
  if (age <= 30) {
    return RecencyBucket.Month;
  }
  if (age <= 90) {
    return RecencyBucket.Quarter;
  }
  return RecencyBucket.Older;
}

export const NO_TASK = 'NONE';
export type TaskFilter = TaskStatuses | typeof NO_TASK;

export interface AnalyticsFilterState {
  datePreset: DatePreset;
  dateRange: DateRange;
  projectKey: string | null;
  qualityGate?: AnalysisStatus;
  recency?: RecencyBucket;
  severity?: AnalyticsSeverity;
  /** A project tag, or {@link UNTAGGED}. */
  tag?: string;
  taskStatus?: TaskFilter;
  type?: AnalyticsIssueType;
}

export const DEFAULT_FILTERS: AnalyticsFilterState = {
  datePreset: DatePreset.AnyTime,
  dateRange: {},
  projectKey: null,
};

/** Filters that pick projects; type and severity only change which issues are counted. */
type ProjectDimension = 'project' | 'date' | 'qualityGate' | 'taskStatus' | 'recency' | 'tag';

/**
 * Projects matching every project filter except the ignored one. A chart passes its own dimension
 * so it keeps showing all of its categories, with the selected one highlighted.
 */
export function filterProjects(
  projects: AnalyticsProject[],
  filters: AnalyticsFilterState,
  context: { now: Date; taskStatuses: Record<string, TaskStatuses> },
  ignore?: ProjectDimension,
) {
  const bounds = getDateBounds(filters.datePreset, filters.dateRange, context.now);
  const range: AnalysisRange = {
    from: bounds.from ? startOfDay(bounds.from) : undefined,
    to: bounds.to ? endOfDay(bounds.to) : undefined,
  };
  const matchers = PROJECT_MATCHERS.filter(([dimension]) => dimension !== ignore).map(
    ([, matches]) => matches,
  );

  return projects.filter((project) =>
    matchers.every((matches) => matches(project, filters, context, range)),
  );
}

/** The analysis date range picked by the date filter, from the start of its first day to the end of its last. */
interface AnalysisRange {
  from?: Date;
  to?: Date;
}

/** Whether a project passes the filter of one dimension; an unset filter lets every project through. */
type ProjectMatcher = (
  project: AnalyticsProject,
  filters: AnalyticsFilterState,
  context: { now: Date; taskStatuses: Record<string, TaskStatuses> },
  range: AnalysisRange,
) => boolean;

/** One matcher per project dimension, in the order they are checked. */
const PROJECT_MATCHERS: Array<[ProjectDimension, ProjectMatcher]> = [
  ['project', (project, { projectKey }) => projectKey === null || project.key === projectKey],
  ['qualityGate', (project, { qualityGate }) => !qualityGate || project.status === qualityGate],
  ['tag', (project, { tag }) => tag === undefined || tag === '' || hasTag(project, tag)],
  [
    'taskStatus',
    (project, { taskStatus }, { taskStatuses }) =>
      !taskStatus || (taskStatuses[project.key] ?? NO_TASK) === taskStatus,
  ],
  [
    'recency',
    (project, { recency }, { now }) =>
      !recency || getRecencyBucket(project.analysisDate, now) === recency,
  ],
  ['date', (project, _filters, _context, range) => isAnalyzedWithin(project, range)],
];

/** Whether a project was last analyzed within the range; without a range, every project is. */
function isAnalyzedWithin(project: AnalyticsProject, { from, to }: AnalysisRange) {
  if (from === undefined && to === undefined) {
    return true;
  }
  if (!project.analysisDate) {
    return false;
  }
  const analysisDate = parseDate(project.analysisDate);
  return !((from !== undefined && analysisDate < from) || (to !== undefined && analysisDate > to));
}

/** Whether a project carries the tag, or has none when the tag is {@link UNTAGGED}. */
export function hasTag(project: AnalyticsProject, tag: string) {
  return tag === UNTAGGED ? project.tags.length === 0 : project.tags.includes(tag);
}
