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

import styled from '@emotion/styled';
import {
  IconArrowDownRight,
  IconArrowRight,
  IconArrowUpRight,
  IconBug,
  IconCheckCircle,
  IconClock,
  IconError,
  IconSecurityFinding,
  IconStatusResolved,
  IconWarning,
  Text,
  TextSize,
} from '@sonarsource/echoes-react';
import * as React from 'react';
import { formatMeasure } from '~sonar-aligned/helpers/measures';
import { MetricType } from '~sonar-aligned/types/metrics';
import {
  QualityTrendPoint,
  getExceptions,
  getIssueResolutions,
  getOrganizationActivity,
  getQualityTrend,
  getSecurityRemediation,
} from '../../../api/analytics';
import { getOrganizationHealth } from '../../../api/codescan-analytics';
import { hasMessage, translate, translateWithParameters } from '../../../helpers/l10n';
import { formatChange, getActivityRequest, getChange } from '../activity';
import { BriefData, Insight, buildInsights, formatDays } from '../brief';
import { share } from '../health';
import {
  fetchCurrentIssues,
  periodEndDate,
  periodStart,
  usePeriodEnd,
  withCurrent,
} from '../period';
import { healthInScope, scopeParam, useProjectScope, useScopedIssuesUrl } from '../projectScope';
import { getFocusList } from '../quality';
import { AnalyticsSection, AnalyticsTab } from '../report';
import { formatHours } from '../roi';
import { periodRequest } from '../useLoaded';
import { useOverviewData } from '../useOverviewData';
import ChartCard from './charts/ChartCard';
import { MAGNITUDE_COLOR, STATUS_COLORS, tint } from './charts/colors';
import { toDelta } from './charts/Delta';
import { DashboardSkeleton, LoadError, SkeletonBlock, useRetry } from './DashboardStates';
import { SlaList } from './SecurityRemediationPanel';
import StatTile, { InfoText } from './StatTile';
import SummaryProjects from './SummaryProjects';
import { useNavigate } from 'react-router-dom';

interface Props {
  /** Opens the tab (and optional section) with the detail of a figure; figures are not clickable without it. */
  onOpen?: (tab: AnalyticsTab, section?: AnalyticsSection) => void;
  organization: string;
  period: number;
}

const OPEN = 'OPEN,CONFIRMED';

const TOP_RISKS = 3;
const EXPIRING_SOON_DAYS = 30;
/**
 * An optional part that takes longer than this is left out, so one slow service cannot hold the whole brief back.
 * Parts the headline numbers are computed from have no limit: leaving one out would show older counts than the Risk tab.
 */
const OPTIONAL_TIMEOUT_MS = 8000;

/** Every part but the quality trend is optional: a part that fails is left out of the brief. */
async function fetchBrief(
  organization: string,
  days: number,
  project?: string,
  end?: string,
): Promise<BriefData> {
  // The same requests the Risk, Governance and Activity tabs make, so the answers are shared through the cache.
  const scope = scopeParam(project);
  const request = { organization, ...periodRequest(days, end), ...scope };
  const activityRequest = {
    organization,
    ...getActivityRequest(days, periodEndDate(end)),
    ...scope,
  };
  const scored = <T,>(promise: Promise<T>) => promise.catch(() => undefined);
  const optional = <T,>(promise: Promise<T>) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), OPTIONAL_TIMEOUT_MS);
    });
    return Promise.race([scored(promise), timeout]).finally(() => clearTimeout(timer));
  };
  const [trend, current, resolutions, security, activity, health, exceptions] = await Promise.all([
    getQualityTrend(request),
    scored(fetchCurrentIssues(organization, project)),
    scored(getIssueResolutions(request)),
    scored(getSecurityRemediation(request)),
    scored(getOrganizationActivity(activityRequest)),
    optional(getOrganizationHealth(organization).then((h) => healthInScope(h, project))),
    optional(
      getExceptions({ organization, ps: 1, soonDays: EXPIRING_SOON_DAYS, ...scope }).then(
        ({ summary }) => summary,
      ),
    ),
  ]);
  return {
    activity,
    exceptions,
    qualityGateChanges: health?.qualityGateChanges,
    resolutions,
    security,
    // a range that ended in the past keeps its own last point: today's counts belong to no day of it
    trend: end === undefined ? withCurrent(trend.timeline, current) : trend.timeline,
  };
}

/**
 * Loads the brief for an organization and period, again on each retry; a failed load keeps the previous data of the
 * same organization, never another organization's.
 */
function useBrief(organization: string, period: number) {
  const project = useProjectScope();
  const end = usePeriodEnd();
  const [loaded, setLoaded] = React.useState<{ data: BriefData; organization: string }>();
  const data = loaded?.organization === organization ? loaded.data : undefined;
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(false);
  const [attempt, retry] = useRetry();

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    fetchBrief(organization, period, project, end).then(
      (result) => {
        if (active) {
          setLoaded({ data: result, organization });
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
  }, [organization, period, project, end, attempt]);

  return { data, error, loading, retry };
}

/**
 * One page for leadership: the headline numbers with how they moved, a written summary of what changed, where to act,
 * and the projects table. It prints to a clean PDF and copies as plain text.
 */
export default function ExecutiveBrief({ onOpen, organization, period }: Readonly<Props>) {
  const [now] = React.useState(() => new Date());
  const { data, error, loading, retry } = useBrief(organization, period);
  const overview = useOverviewData(organization);
  const insights = React.useMemo(() => (data ? buildInsights(data) : []), [data]);

  return (
    <div>
      {error && (
        <LoadError
          message={translate('analytics.brief.load_error')}
          onRetry={retry}
          retrying={loading}
        />
      )}

      {data === undefined ? (
        // also right after the organization changed, before its load has started
        (loading || !error) && <BriefSkeleton />
      ) : (
        <BriefContent
          data={data}
          insights={insights}
          loading={loading}
          now={now}
          onOpen={onOpen}
          organization={organization}
          overview={overview}
        />
      )}
    </div>
  );
}

/** The loaded brief: dimmed and marked busy while a newer one loads. */
function BriefContent({
  data,
  insights,
  loading,
  now,
  onOpen,
  organization,
  overview,
}: Readonly<{
  data: BriefData;
  insights: Insight[];
  loading: boolean;
  now: Date;
  onOpen?: (tab: AnalyticsTab, section?: AnalyticsSection) => void;
  organization: string;
  overview: ReturnType<typeof useOverviewData>;
}>) {
  return (
    <div aria-busy={loading} className={loading ? 'sw-opacity-50' : undefined}>
      <HeadlineCards data={data} onOpen={onOpen} organization={organization} />

      <InsightsCard className="sw-mb-6" insights={insights} />

      <Kpis data={data} onOpen={onOpen} organization={organization} />

      <div className="sw-grid sw-grid-cols-12 sw-gap-6 sw-mb-6">
        <TopRisks className="sw-col-span-12" now={now} overview={overview} />
      </div>

      <SummaryProjects organization={organization} />
    </div>
  );
}

const INSIGHT_ICONS = {
  good: { Icon: IconArrowUpRight, color: STATUS_COLORS.success },
  bad: { Icon: IconArrowDownRight, color: STATUS_COLORS.danger },
  neutral: { Icon: IconArrowRight, color: STATUS_COLORS.neutral },
};

function InsightsCard({
  className,
  insights,
}: Readonly<{ className?: string; insights: Insight[] }>) {
  return (
    <ChartCard
      className={className}
      description={translate('analytics.brief.insights.description')}
      title={translate('analytics.brief.insights')}
    >
      {insights.length === 0 ? (
        <Text isSubdued>{translate('analytics.brief.insights.none')}</Text>
      ) : (
        <ul className="sw-flex sw-flex-col sw-gap-2 sw-w-full sw-mb-0">
          {insights.map(({ key, text, tone }) => {
            const { Icon, color } = INSIGHT_ICONS[tone];
            return (
              <li className="sw-flex sw-items-start sw-gap-2 sw-w-full sw-mb-0" key={key}>
                <InsightIcon
                  aria-label={translate('analytics.brief.tone', tone)}
                  role="img"
                  style={{ backgroundColor: tint(color, 15), color }}
                >
                  <Icon />
                </InsightIcon>
                <InsightText>{text}</InsightText>
              </li>
            );
          })}
        </ul>
      )}
    </ChartCard>
  );
}

/** Open findings of a point: issues plus security hotspots to review. */
function findingsOf(point: QualityTrendPoint) {
  return point.openIssues + (point.byType?.SECURITY_HOTSPOT ?? 0);
}

/** A count formatted as an integer measure. */
function integer(value: number) {
  return formatMeasure(value, MetricType.Integer);
}

/** A whole percentage, or a dash when there is none. */
function percent(value?: number) {
  return value === undefined ? '-' : `${Math.round(value)}%`;
}

/** Quiet placeholder when a figure has no value; keeps StatTile number styling for real counts. */
function UnavailableValue() {
  return (
    <Text
      as="span"
      isSubdued
      size={TextSize.Small}
      style={{ fontSize: '0.875rem', fontWeight: 400, lineHeight: 1.25 }}
    >
      {hasMessage('analytics.security.unavailable')
        ? translate('analytics.security.unavailable')
        : 'Unavailable'}
    </Text>
  );
}

/** The click handler that opens a tab (and section), or none when figures are not clickable. */
function opener(
  onOpen: ((tab: AnalyticsTab, section?: AnalyticsSection) => void) | undefined,
  tab: AnalyticsTab,
  section?: AnalyticsSection,
) {
  return onOpen ? () => onOpen(tab, section) : undefined;
}

/** The point at the start of the period and the latest one. */
function trendEnds(trend: QualityTrendPoint[]) {
  return { first: periodStart(trend), last: trend[trend.length - 1] };
}

/** A relative change as a delta, where a rise is bad; none without a change. */
function changeDelta(change: number | undefined, label: string) {
  return change === undefined ? undefined : toDelta(change, (r) => formatChange(r), false, label);
}

/** The move between two percentages in points since the period start; none when either is missing. */
function pointsDelta(now: number | undefined, then: number | undefined) {
  return now === undefined || then === undefined
    ? undefined
    : toDelta(
        now - then,
        (r) => formatChange(r, ' pts'),
        true,
        translate('analytics.quality.since_period_start'),
      );
}

/** Quality gate pass rate of a point, as a percentage. */
function passRateOf(point: QualityTrendPoint) {
  return share(point.passed, point.passed + point.failed);
}

/** Blocker plus critical issues of a point; unknown without a severity breakdown. */
function blockersOf({ bySeverity }: QualityTrendPoint) {
  return bySeverity ? (bySeverity.BLOCKER ?? 0) + (bySeverity.CRITICAL ?? 0) : undefined;
}

type TileProps = Readonly<{ data: BriefData; onClick?: () => void }>;

/** Quality gate compliance: the share of gated projects that pass. */
function ComplianceTile({ data, onClick }: TileProps) {
  const { first, last } = trendEnds(data.trend);
  const gated = last ? last.passed + last.failed : 0;
  const passNow = last ? share(last.passed, gated) : undefined;
  const passThen = first ? passRateOf(first) : undefined;
  return (
    <StatTile
      color={STATUS_COLORS.success}
      delta={pointsDelta(passNow, passThen)}
      footnote={
        last && gated > 0
          ? translateWithParameters(
              'analytics.brief.headline.compliance.footnote',
              integer(last.passed),
              integer(gated),
            )
          : undefined
      }
      icon={<IconCheckCircle />}
      info={translate('analytics.quality.pass_rate.info')}
      label={translate('analytics.brief.headline.compliance')}
      onClick={onClick}
      trend={data.trend.map(passRateOf)}
    >
      {percent(passNow)}
    </StatTile>
  );
}

/** Open findings: issues plus hotspots to review. Opens Issues filtered to the open findings the figure counts. */
function FindingsTile({
  data,
  organization,
}: Readonly<{ data: BriefData; organization: string }>) {
  const navigate = useNavigate();
  const scopedIssuesUrl = useScopedIssuesUrl();
  const { first, last } = trendEnds(data.trend);
  const findingsChange = last && first ? getChange(findingsOf(last), findingsOf(first)) : undefined;
  return (
    <StatTile
      color={MAGNITUDE_COLOR}
      delta={changeDelta(findingsChange, translate('analytics.quality.since_period_start'))}
      footnote={
        last
          ? translateWithParameters(
              'analytics.brief.headline.findings.footnote',
              integer(last.openIssues),
              integer(last.byType?.SECURITY_HOTSPOT ?? 0),
            )
          : undefined
      }
      icon={<IconBug />}
      info={translate('analytics.brief.headline.findings.info')}
      label={translate('analytics.brief.headline.findings')}
      onClick={() => navigate(scopedIssuesUrl({ issueStatuses: OPEN }, organization))}
      trend={data.trend.map(findingsOf)}
    >
      {last ? integer(findingsOf(last)) : '-'}
    </StatTile>
  );
}

/** Release blockers: blocker and critical issues. Opens Issues filtered to those severities and open status. */
function BlockersTile({
  data,
  organization,
}: Readonly<{ data: BriefData; organization: string }>) {
  const navigate = useNavigate();
  const scopedIssuesUrl = useScopedIssuesUrl();
  const { last } = trendEnds(data.trend);
  const blockers = last?.bySeverity?.BLOCKER ?? 0;
  const criticals = last?.bySeverity?.CRITICAL ?? 0;
  return (
    <StatTile
      color={blockers + criticals > 0 ? STATUS_COLORS.danger : STATUS_COLORS.success}
      footnote={translateWithParameters(
        'analytics.brief.headline.blockers.footnote',
        integer(blockers),
        integer(criticals),
      )}
      icon={<IconError />}
      info={translate('analytics.brief.headline.blockers.info')}
      label={translate('analytics.brief.headline.blockers')}
      onClick={() =>
        navigate(
          scopedIssuesUrl(
            { issueStatuses: OPEN, severities: 'BLOCKER,CRITICAL' },
            organization,
          ),
        )
      }
      trend={data.trend.map(blockersOf)}
    >
      {last ? integer(blockers + criticals) : '-'}
    </StatTile>
  );
}

/** Accepted, exception and false-positive issues, with how many expire soon. Opens Issues filtered to those statuses. */
function ExceptionsTile({
  data,
  organization,
}: Readonly<{ data: BriefData; organization: string }>) {
  const navigate = useNavigate();
  const scopedIssuesUrl = useScopedIssuesUrl();
  const { exceptions } = data;
  return (
    <StatTile
      color={STATUS_COLORS.warning}
      footnote={
        exceptions
          ? translateWithParameters(
              'analytics.brief.headline.exceptions.footnote',
              integer(exceptions.expiringSoon),
              exceptions.soonDays,
            )
          : undefined
      }
      icon={<IconWarning />}
      info={translate('analytics.brief.headline.exceptions.info')}
      label={translate('analytics.brief.headline.exceptions')}
      onClick={
        exceptions
          ? () =>
              navigate(
                scopedIssuesUrl(
                  { issueStatuses: 'ACCEPTED,EXCEPTION,FALSE_POSITIVE' },
                  organization,
                ),
              )
          : undefined
      }
    >
      {exceptions
        ? integer(exceptions.accepted + (exceptions.exception ?? 0) + exceptions.falsePositive)
        : '-'}
    </StatTile>
  );
}

/**
 * The four figures a reader checks first: compliance, findings, release blockers and exceptions.
 * Findings, blockers and exceptions open the matching issues; compliance opens its report section.
 */
function HeadlineCards({
  data,
  onOpen,
  organization,
}: Readonly<{
  data: BriefData;
  onOpen?: (tab: AnalyticsTab, section?: AnalyticsSection) => void;
  organization: string;
}>) {
  return (
    <div className="sw-grid sw-grid-cols-4 sw-gap-4 sw-mb-6">
      <ComplianceTile
        data={data}
        onClick={opener(onOpen, AnalyticsTab.Compliance, AnalyticsSection.Compliance)}
      />
      <FindingsTile data={data} organization={organization} />
      <BlockersTile data={data} organization={organization} />
      <ExceptionsTile data={data} organization={organization} />
    </div>
  );
}

/** Open vulnerabilities and how they moved since the period start. */
function VulnerabilitiesTile({
  data,
  organization,
}: Readonly<{ data: BriefData; organization: string }>) {
  const navigate = useNavigate();
  const scopedIssuesUrl = useScopedIssuesUrl();
  const { first, last } = trendEnds(data.trend);
  const vulnerabilityChange = getChange(last?.vulnerabilities, first?.vulnerabilities);
  return (
    <StatTile
      onClick={() =>
        navigate(
          scopedIssuesUrl({ issueStatuses: OPEN, types: 'VULNERABILITY' }, organization),
        )
      }
      color={STATUS_COLORS.danger}
      delta={changeDelta(vulnerabilityChange, translate('analytics.quality.since_period_start'))}
      icon={<IconSecurityFinding />}
      info={translate('analytics.quality.vulnerabilities.info')}
      label={translate('analytics.quality.vulnerabilities')}
      trend={data.trend.map(({ vulnerabilities }) => vulnerabilities)}
    >
      {last ? integer(last.vulnerabilities) : '-'}
    </StatTile>
  );
}

/** The average time to fix security issues, against the previous period when that one is complete. */
function MttrTile({ data, onClick }: TileProps) {
  const { security } = data;
  const attfChange = security?.previous.complete
    ? getChange(security.totals.averageTimeToFixMs, security.previous.averageTimeToFixMs)
    : undefined;
  return (
    <StatTile
      onClick={onClick}
      color={STATUS_COLORS.info}
      delta={changeDelta(attfChange, translate('analytics.activity.vs_previous_period'))}
      icon={<IconClock />}
      info={translate('analytics.security.mttr.info')}
      label={translate('analytics.security.mttr')}
    >
      {security?.totals.averageTimeToFixMs === undefined ? (
        <UnavailableValue />
      ) : (
        formatDays(security.totals.averageTimeToFixMs)
      )}
    </StatTile>
  );
}

/** The share of security issues fixed within their SLA, with the ones open past it. */
function SlaComplianceTile({ data, onClick }: TileProps) {
  const { security } = data;
  const compliance = security
    ? share(security.totals.fixedWithinSla, security.totals.fixed)
    : undefined;
  return (
    <StatTile
      onClick={onClick}
      color={
        compliance === undefined || compliance >= 90 ? STATUS_COLORS.success : STATUS_COLORS.warning
      }
      footnote={
        security
          ? translateWithParameters(
              'analytics.brief.past_sla_footnote',
              integer(security.totals.openPastSla),
            )
          : undefined
      }
      icon={<IconCheckCircle />}
      info={
        security ? (
          <InfoText text={translate('analytics.security.compliance.info')}>
            <SlaList severities={security.severities} />
          </InfoText>
        ) : (
          translate('analytics.security.compliance.info')
        )
      }
      label={translate('analytics.security.compliance')}
    >
      {compliance === undefined ? <UnavailableValue /> : percent(compliance)}
    </StatTile>
  );
}

/** The remediation backlog in hours and how it moved since the period start. */
function BacklogTile({ data, onClick }: TileProps) {
  const { first, last } = trendEnds(data.trend);
  const backlogChange = getChange(last?.remediationEffortMinutes, first?.remediationEffortMinutes);
  return (
    <StatTile
      onClick={onClick}
      color={MAGNITUDE_COLOR}
      delta={changeDelta(backlogChange, translate('analytics.quality.since_period_start'))}
      footnote={
        last
          ? translateWithParameters('analytics.roi.backlog_footnote', integer(last.openIssues))
          : undefined
      }
      icon={<IconClock />}
      info={translate('analytics.roi.backlog.info')}
      label={translate('analytics.roi.backlog')}
      trend={data.trend.map(({ remediationEffortMinutes }) => remediationEffortMinutes)}
    >
      {last ? formatHours(last.remediationEffortMinutes) : '-'}
    </StatTile>
  );
}

/** Issues introduced minus resolved: below zero the backlog shrank. */
function NetChangeTile({ data, onClick }: TileProps) {
  const resolutions = data.resolutions?.totals;
  const netChange = resolutions?.netChange;
  return (
    <StatTile
      onClick={onClick}
      color={
        netChange === undefined || netChange <= 0 ? STATUS_COLORS.success : STATUS_COLORS.danger
      }
      footnote={
        resolutions
          ? translateWithParameters(
              'analytics.brief.net_change_footnote',
              integer(resolutions.resolved),
              integer(resolutions.introduced),
            )
          : translate('analytics.brief.net_change_unavailable')
      }
      icon={<IconStatusResolved />}
      info={translate('analytics.brief.net_change.info')}
      label={translate('analytics.brief.net_change')}
      trend={data.trend.map(({ openIssues }) => openIssues)}
    >
      {netChange === undefined ? '-' : formatSigned(netChange, integer)}
    </StatTile>
  );
}

function Kpis({
  data,
  onOpen,
  organization,
}: Readonly<{
  data: BriefData;
  onOpen?: (tab: AnalyticsTab, section?: AnalyticsSection) => void;
  organization: string;
}>) {
  return (
    <div className="sw-grid sw-grid-cols-2 sm:sw-grid-cols-5 sw-gap-4 sw-mb-6">
      <VulnerabilitiesTile data={data} organization={organization} />
      <MttrTile
        data={data}
        onClick={opener(onOpen, AnalyticsTab.Risk, AnalyticsSection.Remediation)}
      />
      <SlaComplianceTile
        data={data}
        onClick={opener(onOpen, AnalyticsTab.Risk, AnalyticsSection.Remediation)}
      />
      <BacklogTile
        data={data}
        onClick={opener(onOpen, AnalyticsTab.Risk, AnalyticsSection.Remediation)}
      />
      <NetChangeTile
        data={data}
        onClick={opener(onOpen, AnalyticsTab.Compliance, AnalyticsSection.Compliance)}
      />
    </div>
  );
}

function TopRisks({
  className,
  now,
  overview,
}: Readonly<{ className: string; now: Date; overview: ReturnType<typeof useOverviewData> }>) {
  const items = React.useMemo(
    () => getFocusList(overview.projects, overview.matrices, overview.taskStatuses, now, TOP_RISKS),
    [overview.projects, overview.matrices, overview.taskStatuses, now],
  );
  return (
    <ChartCard
      asOfToday
      className={className}
      description={translate('analytics.brief.risks.description')}
      loading={overview.loadingIssues || overview.loadingTasks}
      title={translate('analytics.brief.risks')}
    >
      {items.length === 0 ? (
        <Text isSubdued>{translate('analytics.focus.none')}</Text>
      ) : (
        <ol className="sw-flex sw-flex-col sw-gap-3">
          {items.map(({ project, reasons }, i) => (
            <li className="sw-flex sw-items-start sw-gap-3" key={project.key}>
              <Rank>{i + 1}</Rank>
              <span className="sw-flex sw-flex-col">
                <Text className="sw-typo-semibold">{project.name}</Text>
                <Text isSubdued>
                  {reasons
                    .map(({ count, reason }) =>
                      count === undefined
                        ? translate('analytics.focus.reason', reason)
                        : translateWithParameters(`analytics.focus.reason.${reason}`, count),
                    )
                    .join(' · ')}
                </Text>
              </span>
            </li>
          ))}
        </ol>
      )}
    </ChartCard>
  );
}

const InsightIcon = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border-radius: 50%;
`;

/** Full card width: Echoes Text keeps a readable measure that wraps early in a wide panel. */
const InsightText = styled.p`
  flex: 1 1 0;
  min-width: 0;
  margin: 0;
  max-width: none;
  color: var(--echoes-color-text-default);
  font: var(--echoes-typography-text-default-regular);
`;

const Rank = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background-color: var(--echoes-color-background-accent-weak-default);
  color: var(--echoes-color-text-accent);
  font-weight: 700;
`;

/** A count with its sign, so a change reads at a glance: +12, −8, 0. The minus is the typographic one. */
function formatSigned(value: number, format: (n: number) => string) {
  if (value === 0) {
    return format(0);
  }
  return `${value > 0 ? '+' : '\u2212'}${format(Math.abs(value))}`;
}

/** The shape of the brief while it loads. */
function BriefSkeleton() {
  return (
    <DashboardSkeleton>
      <div className="sw-grid sw-grid-cols-4 sw-gap-4 sw-mb-6">
        {[0, 1, 2, 3].map((i) => (
          <SkeletonBlock key={i} style={{ height: 132 }} />
        ))}
      </div>
      <div className="sw-grid sw-grid-cols-12 sw-gap-4 sw-mb-6">
        <SkeletonBlock className="sw-col-span-12" style={{ height: 180 }} />
      </div>
      <div className="sw-grid sw-grid-cols-2 sm:sw-grid-cols-5 sw-gap-4 sw-mb-6">
        {[0, 1, 2, 3, 4].map((i) => (
          <SkeletonBlock key={i} style={{ height: 132 }} />
        ))}
      </div>
      <div className="sw-grid sw-grid-cols-12 sw-gap-6">
        <SkeletonBlock className="sw-col-span-12 sm:sw-col-span-7" style={{ height: 240 }} />
        <SkeletonBlock className="sw-col-span-12 sm:sw-col-span-5" style={{ height: 240 }} />
      </div>
    </DashboardSkeleton>
  );
}
