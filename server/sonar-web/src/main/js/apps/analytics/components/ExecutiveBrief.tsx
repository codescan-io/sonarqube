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
} from '@sonarsource/echoes-react';
import * as React from 'react';
import { Card } from '~design-system';
import { formatMeasure } from '~sonar-aligned/helpers/measures';
import { MetricType } from '~sonar-aligned/types/metrics';
import {
  HealthWeights,
  QualityTrendPoint,
  getExceptions,
  getHealthWeights,
  getIssueResolutions,
  getOrganizationActivity,
  getQualityTrend,
  getSecurityRemediation,
} from '../../../api/analytics';
import { getOrganizationHealth } from '../../../api/codescan-analytics';
import { translate, translateWithParameters } from '../../../helpers/l10n';
import { formatChange, getActivityRequest, getChange } from '../activity';
import { BriefData, Insight, buildInsights, computeOrganizationHealth, formatDays } from '../brief';
import { Health, share } from '../health';
import { fetchCurrentIssues, periodStart, withCurrent } from '../period';
import { getFocusList } from '../quality';
import { AnalyticsTab } from '../report';
import { formatHours } from '../roi';
import { computeTeams, hasTeams } from '../teams';
import { periodRequest } from '../useLoaded';
import { useOverviewData } from '../useOverviewData';
import { UNTAGGED } from '../utils';
import ChartCard from './charts/ChartCard';
import { MAGNITUDE_COLOR, STATUS_COLORS, tint } from './charts/colors';
import { toDelta } from './charts/Delta';
import { DashboardSkeleton, LoadError, SkeletonBlock, useRetry } from './DashboardStates';
import HealthBreakdown from './HealthBreakdown';
import HealthGrade, { GRADE_COLORS } from './HealthGrade';
import { postureChange, securityPosture } from './SecurityPostureTrend';
import { SlaList } from './SecurityRemediationPanel';
import StatTile, { InfoText } from './StatTile';

interface Props {
  /** Opens the tab with the detail of a figure; figures are not clickable without it. */
  onOpen?: (tab: AnalyticsTab) => void;
  organization: string;
  period: number;
}

const TOP_RISKS = 3;
const EXPIRING_SOON_DAYS = 30;
const TEAMS_SHOWN = 3;
/**
 * An optional part that takes longer than this is left out, so one slow service cannot hold the whole brief back.
 * Parts the health score and the headline numbers are computed from have no limit: leaving one out would quietly
 * change the grade, or show older counts than the Risk tab.
 */
const OPTIONAL_TIMEOUT_MS = 8000;

/** Every part but the quality trend is optional: a part that fails is left out of the brief. */
async function fetchBrief(organization: string, days: number): Promise<BriefData> {
  // The same requests the Risk, Governance and Activity tabs make, so the answers are shared through the cache.
  const request = { organization, ...periodRequest(days) };
  const activityRequest = { organization, ...getActivityRequest(days, new Date()) };
  const scored = <T,>(promise: Promise<T>) => promise.catch(() => undefined);
  const optional = <T,>(promise: Promise<T>) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), OPTIONAL_TIMEOUT_MS);
    });
    return Promise.race([scored(promise), timeout]).finally(() => clearTimeout(timer));
  };
  const [trend, current, resolutions, security, activity, health, healthWeights, exceptions] =
    await Promise.all([
      getQualityTrend(request),
      scored(fetchCurrentIssues(organization)),
      scored(getIssueResolutions(request)),
      scored(getSecurityRemediation(request)),
      scored(getOrganizationActivity(activityRequest)),
      optional(getOrganizationHealth(organization)),
      // no time limit: the score would otherwise silently use the default weights
      scored(getHealthWeights(organization)),
      optional(
        getExceptions({ organization, ps: 1, soonDays: EXPIRING_SOON_DAYS }).then(
          ({ summary }) => summary,
        ),
      ),
    ]);
  return {
    activity,
    exceptions,
    healthWeights,
    qualityGateChanges: health?.qualityGateChanges,
    resolutions,
    security,
    trend: withCurrent(trend.timeline, current),
  };
}

/**
 * Loads the brief for an organization and period, again on each retry; a failed load keeps the previous data of the
 * same organization, never another organization's. Weights saved while a load is on its way win over the ones that
 * load read before the save.
 */
function useBrief(organization: string, period: number) {
  const [loaded, setLoaded] = React.useState<{ data: BriefData; organization: string }>();
  const data = loaded?.organization === organization ? loaded.data : undefined;
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(false);
  const [attempt, retry] = useRetry();
  const saved = React.useRef<{ count: number; organization?: string; weights?: HealthWeights }>({
    count: 0,
  });

  React.useEffect(() => {
    let active = true;
    const savesAtStart = saved.current.count;
    setLoading(true);
    setError(false);
    fetchBrief(organization, period).then(
      (result) => {
        if (active) {
          const { count, organization: savedFor, weights } = saved.current;
          const savedSince = count !== savesAtStart && savedFor === organization;
          setLoaded({
            data: savedSince ? { ...result, healthWeights: weights } : result,
            organization,
          });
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
  }, [organization, period, attempt]);

  const saveWeights = React.useCallback(
    (healthWeights: HealthWeights) => {
      saved.current = { count: saved.current.count + 1, organization, weights: healthWeights };
      setLoaded((previous) =>
        previous?.organization === organization
          ? { ...previous, data: { ...previous.data, healthWeights } }
          : previous,
      );
    },
    [organization],
  );

  return { data, error, loading, retry, saveWeights };
}

/**
 * One page for leadership: an organization health grade and what it is made of, the headline numbers with how they
 * moved, a written summary of what changed, and where to act. It prints to a clean PDF and copies as plain text.
 */
export default function ExecutiveBrief({ onOpen, organization, period }: Readonly<Props>) {
  const [now] = React.useState(() => new Date());
  const { data, error, loading, retry, saveWeights } = useBrief(organization, period);
  const overview = useOverviewData(organization);

  const health = React.useMemo(
    () => (data ? computeOrganizationHealth(data, overview.projects, now) : undefined),
    [data, overview.projects, now],
  );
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

      {data === undefined || health === undefined ? (
        // also right after the organization changed, before its load has started
        (loading || !error) && <BriefSkeleton />
      ) : (
        <BriefContent
          data={data}
          health={health}
          insights={insights}
          loading={loading}
          now={now}
          onOpen={onOpen}
          onWeightsSaved={saveWeights}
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
  health,
  insights,
  loading,
  now,
  onOpen,
  onWeightsSaved,
  organization,
  overview,
}: Readonly<{
  data: BriefData;
  health: Health;
  insights: Insight[];
  loading: boolean;
  now: Date;
  onOpen?: (tab: AnalyticsTab) => void;
  onWeightsSaved: (weights: HealthWeights) => void;
  organization: string;
  overview: ReturnType<typeof useOverviewData>;
}>) {
  return (
    <div aria-busy={loading} className={loading ? 'sw-opacity-50' : undefined}>
      <HeadlineCards data={data} onOpen={onOpen} />

      <div className="sw-grid sw-grid-cols-12 sw-gap-6 sw-mb-6">
        <HealthHero
          className="sw-col-span-12 sm:sw-col-span-5"
          health={health}
          loading={overview.loadingProjects}
          onWeightsSaved={onWeightsSaved}
          organization={organization}
          weights={data.healthWeights}
        />
        <InsightsCard className="sw-col-span-12 sm:sw-col-span-7" insights={insights} />
      </div>

      <Kpis data={data} onOpen={onOpen} />

      <div className="sw-grid sw-grid-cols-12 sw-gap-6 sw-mb-6">
        {hasTeams(overview.projects) ? (
          <>
            <TopRisks className="sw-col-span-12 sm:sw-col-span-7" now={now} overview={overview} />
            <TeamsAtAGlance
              className="sw-col-span-12 sm:sw-col-span-5"
              now={now}
              overview={overview}
            />
          </>
        ) : (
          <TopRisks className="sw-col-span-12" now={now} overview={overview} />
        )}
      </div>

      <Text as="p" isSubdued>
        {translate('analytics.brief.footnote')}
      </Text>
    </div>
  );
}

function HealthHero({
  className,
  health,
  loading,
  onWeightsSaved,
  organization,
  weights,
}: Readonly<{
  className: string;
  health: Health;
  loading: boolean;
  onWeightsSaved: (weights: HealthWeights) => void;
  organization: string;
  weights?: HealthWeights;
}>) {
  return (
    <Card className={className}>
      <div className="sw-flex sw-items-center sw-gap-4 sw-mb-6">
        <HealthGrade grade={health.grade} score={health.score} size="lg" />
        <div>
          <Text as="p" isSubdued>
            {translate('analytics.health.title')}
          </Text>
          <span className="sw-flex sw-items-baseline sw-gap-1">
            <Score style={{ color: health.grade ? GRADE_COLORS[health.grade] : undefined }}>
              {health.score ?? '-'}
            </Score>
            <Text isSubdued>/ 100</Text>
          </span>
        </div>
      </div>
      <HealthBreakdown
        // a fresh editor for each organization: nothing typed for one is ever saved to another
        key={organization}
        health={health}
        loading={loading}
        onSaved={onWeightsSaved}
        organization={organization}
        weights={weights}
      />
    </Card>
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
}: Readonly<{ className: string; insights: Insight[] }>) {
  return (
    <ChartCard
      className={className}
      description={translate('analytics.brief.insights.description')}
      title={translate('analytics.brief.insights')}
    >
      {insights.length === 0 ? (
        <Text isSubdued>{translate('analytics.brief.insights.none')}</Text>
      ) : (
        <ul className="sw-flex sw-flex-col sw-gap-3">
          {insights.map(({ key, text, tone }) => {
            const { Icon, color } = INSIGHT_ICONS[tone];
            return (
              <li className="sw-flex sw-items-start sw-gap-3" key={key}>
                <InsightIcon
                  aria-label={translate('analytics.brief.tone', tone)}
                  role="img"
                  style={{ backgroundColor: tint(color, 15), color }}
                >
                  <Icon />
                </InsightIcon>
                <Text>{text}</Text>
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

/** The click handler that opens a tab, or none when figures are not clickable. */
function opener(onOpen: ((tab: AnalyticsTab) => void) | undefined, tab: AnalyticsTab) {
  return onOpen ? () => onOpen(tab) : undefined;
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

/** Security posture now and at the start of the period. */
function PostureTile({ data, onClick }: TileProps) {
  const { now: postureNow, then: postureThen } = postureChange(data.trend);
  return (
    <StatTile
      color={
        postureNow === undefined || postureNow >= 80 ? STATUS_COLORS.success : STATUS_COLORS.warning
      }
      delta={pointsDelta(postureNow, postureThen)}
      icon={<IconSecurityFinding />}
      info={translate('analytics.brief.headline.posture.info')}
      label={translate('analytics.brief.headline.posture')}
      onClick={onClick}
      trend={data.trend.map(securityPosture)}
    >
      {percent(postureNow)}
    </StatTile>
  );
}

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

/** Open findings: issues plus hotspots to review. */
function FindingsTile({ data, onClick }: TileProps) {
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
      onClick={onClick}
      trend={data.trend.map(findingsOf)}
    >
      {last ? integer(findingsOf(last)) : '-'}
    </StatTile>
  );
}

/** Release blockers: blocker and critical issues. */
function BlockersTile({ data, onClick }: TileProps) {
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
      onClick={onClick}
      trend={data.trend.map(blockersOf)}
    >
      {last ? integer(blockers + criticals) : '-'}
    </StatTile>
  );
}

/** Accepted issues and false positives, with how many expire soon. */
function ExceptionsTile({ data, onClick }: TileProps) {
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
      onClick={onClick}
    >
      {exceptions ? integer(exceptions.accepted + exceptions.falsePositive) : '-'}
    </StatTile>
  );
}

/** What waits for a review: hotspots to review and expired exceptions. */
function ReviewTile({ data, onClick }: TileProps) {
  const { exceptions } = data;
  return (
    <StatTile
      color={
        exceptions && exceptions.hotspotsToReview + exceptions.expired > 0
          ? STATUS_COLORS.danger
          : STATUS_COLORS.success
      }
      footnote={
        exceptions
          ? translateWithParameters(
              'analytics.brief.headline.review.footnote',
              integer(exceptions.hotspotsToReview),
              integer(exceptions.expired),
            )
          : undefined
      }
      icon={<IconClock />}
      info={translate('analytics.governance.exceptions.awaiting_review.info')}
      label={translate('analytics.brief.headline.review')}
      onClick={onClick}
    >
      {exceptions ? integer(exceptions.hotspotsToReview + exceptions.expired) : '-'}
    </StatTile>
  );
}

/**
 * The six figures a reader checks first: security posture, compliance, findings, release blockers, exceptions and what
 * waits for a review. Each opens the tab with its detail.
 */
function HeadlineCards({
  data,
  onOpen,
}: Readonly<{ data: BriefData; onOpen?: (tab: AnalyticsTab) => void }>) {
  return (
    <div className="sw-grid sw-grid-cols-2 sm:sw-grid-cols-3 lg:sw-grid-cols-6 sw-gap-4 sw-mb-6">
      <PostureTile data={data} onClick={opener(onOpen, AnalyticsTab.Risk)} />
      <ComplianceTile data={data} onClick={opener(onOpen, AnalyticsTab.Governance)} />
      <FindingsTile data={data} onClick={opener(onOpen, AnalyticsTab.Risk)} />
      <BlockersTile data={data} onClick={opener(onOpen, AnalyticsTab.Risk)} />
      <ExceptionsTile data={data} onClick={opener(onOpen, AnalyticsTab.Governance)} />
      <ReviewTile data={data} onClick={opener(onOpen, AnalyticsTab.Governance)} />
    </div>
  );
}

/** Open vulnerabilities and how they moved since the period start. */
function VulnerabilitiesTile({ data, onClick }: TileProps) {
  const { first, last } = trendEnds(data.trend);
  const vulnerabilityChange = getChange(last?.vulnerabilities, first?.vulnerabilities);
  return (
    <StatTile
      onClick={onClick}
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

/** The median time to fix security issues, against the previous period when that one is complete. */
function MttrTile({ data, onClick }: TileProps) {
  const { security } = data;
  const mttrChange = security?.previous.complete
    ? getChange(security.totals.medianTimeToFixMs, security.previous.medianTimeToFixMs)
    : undefined;
  return (
    <StatTile
      onClick={onClick}
      color={STATUS_COLORS.info}
      delta={changeDelta(mttrChange, translate('analytics.activity.vs_previous_period'))}
      icon={<IconClock />}
      info={translate('analytics.security.mttr.info')}
      label={translate('analytics.security.mttr')}
    >
      {security?.totals.medianTimeToFixMs === undefined
        ? '-'
        : formatDays(security.totals.medianTimeToFixMs)}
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
      {percent(compliance)}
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
}: Readonly<{ data: BriefData; onOpen?: (tab: AnalyticsTab) => void }>) {
  return (
    <div className="sw-grid sw-grid-cols-2 sm:sw-grid-cols-5 sw-gap-4 sw-mb-6">
      <VulnerabilitiesTile data={data} onClick={opener(onOpen, AnalyticsTab.Risk)} />
      <MttrTile data={data} onClick={opener(onOpen, AnalyticsTab.Risk)} />
      <SlaComplianceTile data={data} onClick={opener(onOpen, AnalyticsTab.Risk)} />
      <BacklogTile data={data} onClick={opener(onOpen, AnalyticsTab.Risk)} />
      <NetChangeTile data={data} onClick={opener(onOpen, AnalyticsTab.Governance)} />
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

function TeamsAtAGlance({
  className,
  now,
  overview,
}: Readonly<{
  className: string;
  now: Date;
  overview: ReturnType<typeof useOverviewData>;
}>) {
  const teams = React.useMemo(
    () =>
      computeTeams({
        effortMinutes: overview.effortMinutes,
        matrices: overview.matrices,
        now,
        projects: overview.projects,
        taskStatuses: overview.taskStatuses,
      }).filter(({ tag }) => tag !== UNTAGGED),
    [overview.effortMinutes, overview.matrices, overview.projects, overview.taskStatuses, now],
  );
  const best = teams.slice(0, TEAMS_SHOWN);
  const worst = teams.length > TEAMS_SHOWN ? teams.slice(-TEAMS_SHOWN).reverse() : [];
  const row = (team: (typeof teams)[number]) => (
    <li className="sw-flex sw-items-center sw-justify-between sw-gap-3" key={team.tag}>
      <span className="sw-flex sw-items-center sw-gap-2 sw-min-w-0">
        <HealthGrade grade={team.health.grade} score={team.health.score} />
        <Text className="sw-truncate">{team.tag}</Text>
      </span>
      <Text isSubdued>{formatHours(team.remediationMinutes)}</Text>
    </li>
  );
  return (
    <ChartCard
      className={className}
      description={translate('analytics.brief.teams.description')}
      loading={overview.loadingIssues || overview.loadingTasks}
      title={translate('analytics.teams.title')}
    >
      <Text as="p" className="sw-typo-semibold sw-mb-2">
        {translate('analytics.brief.teams.leading')}
      </Text>
      <ul className="sw-flex sw-flex-col sw-gap-2 sw-mb-4">{best.map(row)}</ul>
      {worst.length > 0 && (
        <>
          <Text as="p" className="sw-typo-semibold sw-mb-2">
            {translate('analytics.brief.teams.lagging')}
          </Text>
          <ul className="sw-flex sw-flex-col sw-gap-2">{worst.map(row)}</ul>
        </>
      )}
    </ChartCard>
  );
}

const Score = styled.span`
  font-size: 2.5rem;
  font-weight: 700;
  line-height: 1;
`;

const InsightIcon = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border-radius: 50%;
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
      <div className="sw-grid sw-grid-cols-12 sw-gap-6 sw-mb-6">
        <SkeletonBlock className="sw-col-span-12 sm:sw-col-span-5" style={{ height: 280 }} />
        <SkeletonBlock className="sw-col-span-12 sm:sw-col-span-7" style={{ height: 280 }} />
      </div>
      <div className="sw-grid sw-grid-cols-2 sm:sw-grid-cols-3 sw-gap-4 sw-mb-6">
        {[0, 1, 2, 3, 4, 5].map((i) => (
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
