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
  ExceptionSummary,
  HealthSignal,
  HealthWeightValues,
  HealthWeights,
  IssueResolutions,
  OrganizationActivity,
  QualityTrendPoint,
  SecurityRemediation,
} from '../../api/analytics';
import { OrganizationHealth } from '../../api/codescan-analytics';
import { translate, translateWithParameters } from '../../helpers/l10n';
import { getChange, getSuccessRate } from './activity';
import { Health, computeHealth, share } from './health';
import { periodStart } from './period';
import { formatHours } from './roi';
import { AnalyticsProject, RecencyBucket, getRecencyBucket } from './utils';

/** Everything the brief is written from. Optional parts are left out when their service does not answer. */
export interface BriefData {
  activity?: OrganizationActivity;
  /** Accepted and false-positive issues by expiry, and the hotspots to review, as they are now. */
  exceptions?: ExceptionSummary;
  /** The organization's own weights; the defaults are used when they could not be read. */
  healthWeights?: HealthWeights;
  qualityGateChanges?: OrganizationHealth['qualityGateChanges'];
  resolutions?: IssueResolutions;
  security?: SecurityRemediation;
  trend: QualityTrendPoint[];
}

// What the organization health is made of, by weight, until an organization administrator sets other weights.
export const ORGANIZATION_HEALTH_WEIGHTS: HealthWeightValues = {
  qualityGates: 30,
  security: 25,
  velocity: 15,
  reliability: 15,
  freshness: 15,
};

export const HEALTH_SIGNAL_LABELS: Record<HealthSignal, string> = {
  qualityGates: 'analytics.health.component.quality_gates',
  security: 'analytics.health.component.security',
  velocity: 'analytics.health.component.velocity',
  reliability: 'analytics.health.component.reliability',
  freshness: 'analytics.health.component.freshness',
};

/**
 * Organization health from five signals: quality gate pass rate, open security issues within their SLA, issues
 * resolved against issues introduced, analysis success rate, and projects analyzed in the last 30 days.
 */
export function computeOrganizationHealth(
  data: BriefData,
  projects: AnalyticsProject[],
  now: Date,
): Health {
  const last = data.trend[data.trend.length - 1];
  const security = data.security?.totals;
  const resolutions = data.resolutions?.totals;
  const weights = data.healthWeights?.weights ?? ORGANIZATION_HEALTH_WEIGHTS;
  const fresh = projects.filter((project) => {
    const bucket = getRecencyBucket(project.analysisDate, now);
    return bucket === RecencyBucket.Week || bucket === RecencyBucket.Month;
  }).length;
  return computeHealth([
    {
      key: 'qualityGates',
      value: last ? share(last.passed, last.passed + last.failed) : undefined,
      weight: weights.qualityGates,
    },
    {
      key: 'security',
      value: security
        ? (share(security.open - security.openPastSla, security.open) ?? 100)
        : undefined,
      weight: weights.security,
    },
    {
      key: 'velocity',
      value: resolutions ? velocity(resolutions.resolved, resolutions.introduced) : undefined,
      weight: weights.velocity,
    },
    {
      key: 'reliability',
      value: data.activity ? getSuccessRate(data.activity.analyses) : undefined,
      weight: weights.reliability,
    },
    {
      key: 'freshness',
      value: share(fresh, projects.length),
      weight: weights.freshness,
    },
  ]);
}

/** Resolving at least as many issues as are introduced is full marks; resolving none of them is zero. */
function velocity(resolved: number, introduced: number) {
  if (introduced === 0) {
    return resolved > 0 ? 100 : undefined;
  }
  return Math.min(100, (resolved / introduced) * 100);
}

export type InsightTone = 'good' | 'bad' | 'neutral';

export interface Insight {
  key: string;
  text: string;
  tone: InsightTone;
  /** How much it matters, to rank the insights. */
  weight: number;
}

const MIN_CHANGE_PERCENT = 1;
const MAX_INSIGHTS = 6;
const NAMED_PROJECTS = 3;

/**
 * The few sentences that sum up the period, most significant first. Each one is only written when its data is there
 * and something actually moved.
 */
export function buildInsights(data: BriefData, limit = MAX_INSIGHTS): Insight[] {
  const insights = [
    ...trendInsights(data.trend),
    ...securityInsights(data.security),
    backlogInsight(data.resolutions?.totals),
    reliabilityInsight(data.activity),
    gateFailuresInsight(data.qualityGateChanges),
  ].filter((insight): insight is Insight => insight !== undefined);

  return insights.sort((a, b) => b.weight - a.weight).slice(0, limit);
}

/** A whole number, without its sign, formatted for the current locale. */
function integer(value: number) {
  return new Intl.NumberFormat().format(Math.round(Math.abs(value)));
}

/** Whether a percentage change is large enough to be worth a sentence. */
function isSignificant(change: number | undefined): change is number {
  return change !== undefined && Math.abs(change) >= MIN_CHANGE_PERCENT;
}

/** What moved between the start and the end of the period, in pass rate, vulnerabilities, issues and effort. */
function trendInsights(trend: QualityTrendPoint[]): Array<Insight | undefined> {
  // without an analysis at the start of the period, any change would only count first analyses
  const first = periodStart(trend);
  const last = trend[trend.length - 1];
  if (!first || !last) {
    return [];
  }
  return [
    passRateInsight(first, last),
    vulnerabilitiesInsight(first, last),
    openIssuesInsight(first, last),
    remediationInsight(first, last),
  ];
}

/** The quality gate pass rate going up or down by at least a point. */
function passRateInsight(first: QualityTrendPoint, last: QualityTrendPoint): Insight | undefined {
  const passThen = share(first.passed, first.passed + first.failed);
  const passNow = share(last.passed, last.passed + last.failed);
  if (passThen === undefined || passNow === undefined || Math.round(passNow - passThen) === 0) {
    return undefined;
  }
  const points = passNow - passThen;
  return {
    key: 'pass_rate',
    tone: points > 0 ? 'good' : 'bad',
    weight: Math.abs(points) * 2,
    text: translateWithParameters(
      `analytics.brief.insight.pass_rate_${points > 0 ? 'up' : 'down'}`,
      integer(points),
      Math.round(passNow),
    ),
  };
}

/** The number of vulnerabilities going up or down. */
function vulnerabilitiesInsight(
  first: QualityTrendPoint,
  last: QualityTrendPoint,
): Insight | undefined {
  const vulnerabilities = getChange(last.vulnerabilities, first.vulnerabilities);
  if (!isSignificant(vulnerabilities)) {
    return undefined;
  }
  return {
    key: 'vulnerabilities',
    tone: vulnerabilities < 0 ? 'good' : 'bad',
    weight: Math.abs(vulnerabilities) * 1.5,
    text: translateWithParameters(
      `analytics.brief.insight.vulnerabilities_${vulnerabilities < 0 ? 'down' : 'up'}`,
      integer(vulnerabilities),
      integer(last.vulnerabilities),
    ),
  };
}

/** The number of open issues going up or down. */
function openIssuesInsight(first: QualityTrendPoint, last: QualityTrendPoint): Insight | undefined {
  const issues = getChange(last.openIssues, first.openIssues);
  if (!isSignificant(issues)) {
    return undefined;
  }
  return {
    key: 'open_issues',
    tone: issues < 0 ? 'good' : 'bad',
    weight: Math.abs(issues),
    text: translateWithParameters(
      `analytics.brief.insight.open_issues_${issues < 0 ? 'down' : 'up'}`,
      integer(issues),
      integer(last.openIssues - first.openIssues),
    ),
  };
}

/** The remediation effort going up or down. */
function remediationInsight(
  first: QualityTrendPoint,
  last: QualityTrendPoint,
): Insight | undefined {
  const effort = last.remediationEffortMinutes - first.remediationEffortMinutes;
  const effortChange = getChange(last.remediationEffortMinutes, first.remediationEffortMinutes);
  if (!isSignificant(effortChange)) {
    return undefined;
  }
  return {
    key: 'remediation',
    tone: effort < 0 ? 'good' : 'bad',
    weight: Math.abs(effortChange),
    text: translateWithParameters(
      `analytics.brief.insight.remediation_${effort < 0 ? 'down' : 'up'}`,
      formatHours(Math.abs(effort)),
    ),
  };
}

/** How fast security issues get fixed, and whether the open ones are within their SLA. */
function securityInsights(security: SecurityRemediation | undefined): Array<Insight | undefined> {
  if (!security) {
    return [];
  }
  return [mttrInsight(security), slaInsight(security)];
}

/** The average time to fix security issues getting shorter or longer than in the previous period. */
function mttrInsight(security: SecurityRemediation): Insight | undefined {
  const now = security.totals.averageTimeToFixMs;
  const then = security.previous.averageTimeToFixMs;
  const change = security.previous.complete ? getChange(now, then) : undefined;
  if (now === undefined || then === undefined || !isSignificant(change)) {
    return undefined;
  }
  return {
    key: 'mttr',
    tone: change < 0 ? 'good' : 'bad',
    weight: Math.abs(change),
    text: translateWithParameters(
      `analytics.brief.insight.mttr_${change < 0 ? 'faster' : 'slower'}`,
      formatDays(now),
      formatDays(then),
    ),
  };
}

/** Open security issues past their SLA, or all of them within it. */
function slaInsight(security: SecurityRemediation): Insight | undefined {
  const { open, openPastSla } = security.totals;
  if (openPastSla > 0) {
    return {
      key: 'past_sla',
      tone: 'bad',
      weight: 50 + openPastSla,
      text: translateWithParameters(
        'analytics.brief.insight.past_sla',
        integer(openPastSla),
        integer(open),
      ),
    };
  }
  if (open > 0) {
    return {
      key: 'within_sla',
      tone: 'good',
      weight: 10,
      text: translateWithParameters('analytics.brief.insight.within_sla', integer(open)),
    };
  }
  return undefined;
}

/** The backlog shrinking or growing, from issues resolved against issues introduced. */
function backlogInsight(resolutions: IssueResolutions['totals'] | undefined): Insight | undefined {
  const moved = resolutions && (resolutions.resolved > 0 || resolutions.introduced > 0);
  if (!resolutions || !moved) {
    return undefined;
  }
  const shrinking = resolutions.resolved >= resolutions.introduced;
  return {
    key: 'backlog',
    tone: shrinking ? 'good' : 'bad',
    weight:
      Math.abs(
        share(resolutions.resolved - resolutions.introduced, Math.max(resolutions.introduced, 1)) ??
          0,
      ) / 2,
    text: translateWithParameters(
      `analytics.brief.insight.backlog_${shrinking ? 'shrinking' : 'growing'}`,
      integer(resolutions.fixed + resolutions.removed),
      integer(resolutions.accepted + resolutions.falsePositive),
      integer(resolutions.introduced),
    ),
  };
}

/** The analysis success rate going up or down by at least two points. */
function reliabilityInsight(activity: OrganizationActivity | undefined): Insight | undefined {
  if (!activity) {
    return undefined;
  }
  const now = getSuccessRate(activity.analyses);
  const then = getSuccessRate(activity.previous.analyses);
  const moved = now !== undefined && then !== undefined && Math.abs(now - then) >= 2;
  if (now === undefined || then === undefined || !moved) {
    return undefined;
  }
  return {
    key: 'reliability',
    tone: now > then ? 'good' : 'bad',
    weight: Math.abs(now - then) * 1.5,
    text: translateWithParameters(
      `analytics.brief.insight.reliability_${now > then ? 'up' : 'down'}`,
      Math.round(now),
      Math.round(then),
    ),
  };
}

/** The projects whose quality gate started failing, the first few by name. */
function gateFailuresInsight(changes: BriefData['qualityGateChanges']): Insight | undefined {
  const newlyFailing = (changes ?? []).filter(({ status }) => isFailing(status));
  if (newlyFailing.length === 0) {
    return undefined;
  }
  const names = [
    ...new Set(newlyFailing.map(({ projectKey, projectName }) => projectName ?? projectKey)),
  ];
  const more =
    names.length > NAMED_PROJECTS
      ? ` ${translateWithParameters('analytics.brief.and_more', names.length - NAMED_PROJECTS)}`
      : '';
  return {
    key: 'gate_failures',
    tone: 'bad',
    weight: 40 + names.length * 5,
    text: translateWithParameters(
      'analytics.brief.insight.gate_failures',
      names.length,
      names.slice(0, NAMED_PROJECTS).join(', ') + more,
    ),
  };
}

/** Quality gate events are stored as text, e.g. "Failed", "Red (was Green)". */
function isFailing(status: string) {
  return /^(failed|error|red)/i.test(status.trim());
}

/** "12 days", "1 day", "<1 day" */
export function formatDays(ms: number) {
  const days = ms / (24 * 60 * 60 * 1000);
  if (days < 1) {
    return translate('analytics.brief.less_than_a_day');
  }
  const rounded = Math.round(days);
  return translateWithParameters(
    rounded === 1 ? 'analytics.brief.day' : 'analytics.brief.days',
    rounded,
  );
}
