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

import {
  IconCalendar,
  IconCheckCircle,
  IconClock,
  IconProject,
  IconRefresh,
  IconWarning,
  Text,
} from '@sonarsource/echoes-react';
import { format as formatDate, parseISO } from 'date-fns';
import * as React from 'react';
import { formatMeasure } from '~sonar-aligned/helpers/measures';
import { MetricType } from '~sonar-aligned/types/metrics';
import {
  AnalysisTarget,
  OrganizationActivity,
  OrganizationQueue,
  getOrganizationActivity,
  getOrganizationQueue,
} from '../../../api/analytics';
import { translate, translateWithParameters } from '../../../helpers/l10n';
import {
  ActivityDrilldown as Drilldown,
  SLOW_QUEUE_MS,
  formatChange,
  formatDuration,
  getActivityRequest,
  getChange,
  getSuccessRate,
} from '../activity';
import { periodEndDate, usePeriodEnd } from '../period';
import { scopeParam, useProjectScope } from '../projectScope';
import { useIsReport } from '../report';
import { scrollBelowHeader } from '../scroll';
import ActivityDrilldown from './ActivityDrilldown';
import BarList from './charts/BarList';
import ChartCard from './charts/ChartCard';
import { MAGNITUDE_COLOR, STATUS_COLORS } from './charts/colors';
import ColumnTimeline from './charts/ColumnTimeline';
import { toDelta } from './charts/Delta';
import LineTimeline from './charts/LineTimeline';
import { DashboardSkeleton, LoadError, SkeletonBlock, useRetry } from './DashboardStates';
import PullRequestsPanel from './PullRequestsPanel';
import StatTile from './StatTile';

interface Props {
  organization: string;
  period: number;
}

const TARGETS: AnalysisTarget[] = ['MAIN', 'BRANCH', 'PULL_REQUEST', 'UNKNOWN'];

const STATUS_SERIES = [
  {
    color: STATUS_COLORS.success,
    key: 'success',
    label: translate('background_task.status.SUCCESS'),
  },
  { color: STATUS_COLORS.danger, key: 'failed', label: translate('background_task.status.FAILED') },
  {
    color: STATUS_COLORS.warning,
    key: 'canceled',
    label: translate('background_task.status.CANCELED'),
  },
];

const TIME_SERIES = [
  { color: MAGNITUDE_COLOR, key: 'median', label: translate('analytics.activity.median') },
  { color: MAGNITUDE_COLOR, dashed: true, key: 'p90', label: translate('analytics.activity.p90') },
];

/** The organization's activity over the period and its queue now, reloaded when either changes or on retry. */
function useActivity(
  organization: string,
  request: ReturnType<typeof getActivityRequest>,
  attempt: number,
) {
  const [activity, setActivity] = React.useState<OrganizationActivity>();
  const [queue, setQueue] = React.useState<OrganizationQueue>();
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(false);

  const project = useProjectScope();

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    Promise.all([
      getOrganizationActivity({ organization, ...request, ...scopeParam(project) }),
      getOrganizationQueue(organization, project),
    ]).then(
      ([activityResult, queueResult]) => {
        if (active) {
          setActivity(activityResult);
          setQueue(queueResult);
          setLoading(false);
        }
      },
      () => {
        if (active) {
          setError(true);
          setLoading(false);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [organization, request, project, attempt]);

  return { activity, error, loading, queue };
}

/**
 * How much the organization analyses and how long it takes, over the last 7, 30 or 90 days,
 * compared with the period just before.
 */
export default function ActivityDashboard({ organization, period }: Readonly<Props>) {
  const isReport = useIsReport();
  const [drilldown, setDrilldown] = React.useState<Drilldown>();
  const detail = React.useRef<HTMLDivElement>(null);
  const [attempt, retry] = useRetry();
  const end = usePeriodEnd();
  const request = React.useMemo(
    () => getActivityRequest(period, periodEndDate(end)),
    [period, end],
  );
  const { activity, error, loading, queue } = useActivity(organization, request, attempt);

  const toggleDrilldown = (value: Drilldown) =>
    setDrilldown((current) => (current === value ? undefined : value));

  // After a card opens (or switches) its list, scroll to it so the detail sits under the sticky bar.
  React.useEffect(() => {
    if (drilldown !== undefined && detail.current) {
      scrollBelowHeader(detail.current);
    }
  }, [drilldown]);

  return (
    <>
      {error && (
        <LoadError
          message={translate('analytics.activity.load_error')}
          onRetry={retry}
          retrying={loading}
        />
      )}

      {activity === undefined ? (
        !error && <ActivitySkeleton />
      ) : (
        <div aria-busy={loading} className={loading ? 'sw-opacity-50' : undefined}>
          {!isReport && (
            <Text as="p" className="sw-mb-3" isSubdued>
              {translate('analytics.activity.click_hint')}
            </Text>
          )}
          <ActivityTiles
            activity={activity}
            onSelect={toggleDrilldown}
            queue={queue}
            selected={drilldown}
          />
          <div ref={detail}>
            {drilldown && (
              <ActivityDrilldown
                drilldown={drilldown}
                onClose={() => setDrilldown(undefined)}
                organization={organization}
                period={{ from: request.from, timeZone: request.timeZone, to: request.to }}
              />
            )}
          </div>
          <ActivityCharts activity={activity} />
          {/* CodeScan counts pull requests over the last days up to now only: a picked range has none to show */}
          {end === undefined && <PullRequestsPanel days={period} organization={organization} />}
        </div>
      )}
    </>
  );
}

interface TilesProps {
  activity: OrganizationActivity;
  onSelect: (drilldown: Drilldown) => void;
  queue?: OrganizationQueue;
  selected?: Drilldown;
}

/** A change in percent against the previous period, if there is one to compare with. */
function percentDelta(change: number | undefined, upIsGood: boolean, context: string) {
  return change === undefined
    ? undefined
    : toDelta(change, (r) => formatChange(r), upIsGood, context);
}

/** The change of the success rate in points, when both periods have one. */
function successRateDelta(
  successRate: number | undefined,
  previousSuccessRate: number | undefined,
  context: string,
) {
  return successRate === undefined || previousSuccessRate === undefined
    ? undefined
    : toDelta(successRate - previousSuccessRate, (r) => formatChange(r, ' pts'), true, context);
}

/** The share of a bucket's finished analyses that succeeded, if any finished. */
function bucketSuccessRate(bucket: { failed: number; success: number }) {
  return bucket.success + bucket.failed > 0
    ? (bucket.success / (bucket.success + bucket.failed)) * 100
    : undefined;
}

/** A duration, or a dash when there is none. */
function durationOrDash(ms: number | undefined) {
  return ms === undefined ? '-' : formatDuration(ms);
}

/** A message with a duration, or nothing when there is no duration. */
function durationNote(key: string, ms: number | undefined) {
  return ms === undefined ? undefined : translateWithParameters(key, formatDuration(ms));
}

/** What the queue is working on now and how long its oldest pending task has waited. */
function queueFootnote(queue: OrganizationQueue | undefined, integer: (value: number) => string) {
  if (queue === undefined) {
    return undefined;
  }
  return [
    translateWithParameters('analytics.activity.in_progress', integer(queue.inProgress)),
    durationNote('analytics.activity.oldest_pending', queue.oldestPendingAgeMs),
  ]
    .filter(Boolean)
    .join(' · ');
}

function ActivityTiles({ activity, onSelect, queue, selected }: Readonly<TilesProps>) {
  const isReport = useIsReport();
  const { analyses, previous, totalProjects } = activity;
  const drill = (drilldown: Drilldown) => ({
    onClick: isReport ? undefined : () => onSelect(drilldown),
    selected: selected === drilldown,
  });
  const integer = (value: number) => formatMeasure(value, MetricType.Integer);
  const context = translate('analytics.activity.vs_previous_period');
  const { timeline } = activity;

  const totalChange = getChange(analyses.total, previous.analyses.total);
  const successRate = getSuccessRate(analyses);
  const previousSuccessRate = getSuccessRate(previous.analyses);
  const medianChange = getChange(
    analyses.medianExecutionTimeMs,
    previous.analyses.medianExecutionTimeMs,
  );
  const projectsChange = getChange(analyses.projects, previous.analyses.projects);
  const slowQueue = (queue?.oldestPendingAgeMs ?? 0) > SLOW_QUEUE_MS;

  return (
    <div className="sw-grid sw-grid-cols-2 sm:sw-grid-cols-3 sw-gap-4 sw-mb-6">
      <StatTile
        color={MAGNITUDE_COLOR}
        delta={percentDelta(totalChange, true, context)}
        footnote={
          totalChange === undefined ? translate('analytics.activity.no_previous') : undefined
        }
        icon={<IconRefresh />}
        info={translate('analytics.activity.analyses.info')}
        label={translate('analytics.activity.analyses')}
        trend={timeline.map(({ total }) => total)}
        {...drill(Drilldown.Analyses)}
      >
        {integer(analyses.total)}
      </StatTile>
      <StatTile
        color={MAGNITUDE_COLOR}
        delta={percentDelta(projectsChange, true, context)}
        footnote={translateWithParameters('analytics.summary.of_total', integer(totalProjects))}
        icon={<IconProject />}
        info={translate('analytics.activity.projects_analyzed.info')}
        label={translate('analytics.activity.projects_analyzed')}
        {...drill(Drilldown.Projects)}
      >
        {integer(analyses.projects)}
      </StatTile>
      <StatTile
        color={STATUS_COLORS.success}
        delta={successRateDelta(successRate, previousSuccessRate, context)}
        icon={<IconCheckCircle />}
        info={translate('analytics.activity.success_rate.info')}
        label={translate('analytics.activity.success_rate')}
        trend={timeline.map(bucketSuccessRate)}
        {...drill(Drilldown.Failures)}
      >
        {successRate === undefined ? '-' : `${Math.round(successRate * 10) / 10}%`}
      </StatTile>
      <StatTile
        color={STATUS_COLORS.info}
        delta={percentDelta(medianChange, false, context)}
        footnote={durationNote('analytics.activity.p90_value', analyses.p90ExecutionTimeMs)}
        icon={<IconClock />}
        info={translate('analytics.activity.median_time.info')}
        label={translate('analytics.activity.median_time')}
        trend={timeline.map(({ medianExecutionTimeMs }) => medianExecutionTimeMs)}
        {...drill(Drilldown.Slowest)}
      >
        {durationOrDash(analyses.medianExecutionTimeMs)}
      </StatTile>
      <StatTile
        color={STATUS_COLORS.info}
        footnote={durationNote('analytics.activity.average_value', analyses.avgQueueTimeMs)}
        icon={<IconCalendar />}
        info={translate('analytics.activity.queue_time.info')}
        label={translate('analytics.activity.queue_time')}
        {...drill(Drilldown.LongestWaits)}
      >
        {durationOrDash(analyses.medianQueueTimeMs)}
      </StatTile>
      <StatTile
        color={slowQueue ? STATUS_COLORS.warning : MAGNITUDE_COLOR}
        footnote={queueFootnote(queue, integer)}
        icon={slowQueue ? <IconWarning /> : <IconClock />}
        info={translate('analytics.activity.queued_now.info')}
        label={translate('analytics.activity.queued_now')}
        {...drill(Drilldown.Queued)}
      >
        {queue === undefined ? '-' : integer(queue.pending)}
      </StatTile>
    </div>
  );
}

function ActivityCharts({ activity }: Readonly<{ activity: OrganizationActivity }>) {
  const weekly = activity.period.interval === 'week';
  const bucketLabel = (date: string) =>
    weekly
      ? translateWithParameters('analytics.activity.week_of', formatDate(parseISO(date), 'MMM d'))
      : formatDate(parseISO(date), 'MMM d');

  const timeline = activity.timeline.map((bucket) => ({
    key: bucket.date,
    label: bucketLabel(bucket.date),
    values: { success: bucket.success, failed: bucket.failed, canceled: bucket.canceled },
  }));
  const times = activity.timeline.map((bucket) => ({
    key: bucket.date,
    label: bucketLabel(bucket.date),
    values: { median: bucket.medianExecutionTimeMs, p90: bucket.p90ExecutionTimeMs },
  }));
  const hasTimes = activity.timeline.some(
    ({ medianExecutionTimeMs }) => medianExecutionTimeMs !== undefined,
  );

  return (
    <div className="sw-grid sw-grid-cols-12 sw-gap-6 sw-mb-8">
      <ChartCard
        className="sw-col-span-12"
        description={translate(
          weekly ? 'analytics.activity.timeline.weekly' : 'analytics.activity.timeline.daily',
        )}
        title={translate('analytics.activity.timeline')}
      >
        {activity.analyses.total > 0 ? (
          <ColumnTimeline columns={timeline} series={STATUS_SERIES} />
        ) : (
          <Text isSubdued>{translate('analytics.activity.no_analyses')}</Text>
        )}
      </ChartCard>

      <ChartCard
        className="sw-col-span-12"
        description={translate('analytics.activity.time.description')}
        title={translate('analytics.activity.time')}
      >
        {hasTimes ? (
          <LineTimeline formatValue={formatDuration} points={times} series={TIME_SERIES} />
        ) : (
          <Text isSubdued>{translate('analytics.activity.no_analyses')}</Text>
        )}
      </ChartCard>

      <ChartCard
        className="sw-col-span-12 sm:sw-col-span-6"
        description={translate('analytics.activity.targets.description')}
        title={translate('analytics.activity.targets')}
      >
        <BarList
          items={TARGETS.map((target) => ({
            color: MAGNITUDE_COLOR,
            key: target,
            label: translate('analytics.activity.target', target),
            value: activity.targets.find((t) => t.target === target)?.total ?? 0,
          })).filter(({ key, value }) => key !== 'UNKNOWN' || value > 0)}
        />
        <PullRequestAdoption activity={activity} />
      </ChartCard>

      <ChartCard
        className="sw-col-span-12 sm:sw-col-span-6"
        description={translate('analytics.activity.task_types.description')}
        title={translate('analytics.activity.task_types')}
      >
        {activity.taskTypes.length > 0 ? (
          <BarList
            items={activity.taskTypes.map(({ total, type }) => ({
              color: MAGNITUDE_COLOR,
              key: type,
              label: translate('background_task.type', type),
              value: total,
            }))}
          />
        ) : (
          <Text isSubdued>{translate('analytics.activity.no_tasks')}</Text>
        )}
      </ChartCard>
    </div>
  );
}

/** How many projects already get their pull requests analyzed: the clearest sign of shift-left adoption. */
function PullRequestAdoption({ activity }: Readonly<{ activity: OrganizationActivity }>) {
  const withPullRequests = activity.targets.find((t) => t.target === 'PULL_REQUEST')?.projects ?? 0;
  if (activity.totalProjects === 0) {
    return null;
  }
  const share = Math.round((withPullRequests / activity.totalProjects) * 100);
  return (
    <Text as="p" className="sw-mt-4">
      {translateWithParameters(
        'analytics.activity.pr_adoption',
        formatMeasure(withPullRequests, MetricType.Integer),
        formatMeasure(activity.totalProjects, MetricType.Integer),
        share,
      )}
    </Text>
  );
}

/** The six activity tiles, the two timelines and the two breakdowns, while they load. */
function ActivitySkeleton() {
  return (
    <DashboardSkeleton>
      <div className="sw-grid sw-grid-cols-2 sm:sw-grid-cols-3 sw-gap-4 sw-mb-6">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <SkeletonBlock key={i} style={{ height: 132 }} />
        ))}
      </div>
      <div className="sw-grid sw-grid-cols-12 sw-gap-6">
        <SkeletonBlock className="sw-col-span-12" style={{ height: 320 }} />
        <SkeletonBlock className="sw-col-span-12" style={{ height: 320 }} />
        <SkeletonBlock className="sw-col-span-12 sm:sw-col-span-6" style={{ height: 280 }} />
        <SkeletonBlock className="sw-col-span-12 sm:sw-col-span-6" style={{ height: 280 }} />
      </div>
    </DashboardSkeleton>
  );
}
