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

import { Text, TextSize } from '@sonarsource/echoes-react';
import { format } from 'date-fns';
import { QualityTrendPoint } from '../../../api/analytics';
import { parseDate } from '../../../helpers/dates';
import { translate, translateWithParameters } from '../../../helpers/l10n';
import { formatChange } from '../activity';
import { share } from '../health';
import { fromFirstAnalysis, periodStart } from '../period';
import ChartCard from './charts/ChartCard';
import { SECURITY_SEVERITY_COLORS } from './charts/colors';
import ColumnTimeline from './charts/ColumnTimeline';
import Delta, { toDelta } from './charts/Delta';

const SECURITY_SEVERITIES = ['BLOCKER', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];
const POSTURE_COLOR = '#2a78d6';

interface Props {
  className?: string;
  trend: QualityTrendPoint[];
  weekly: boolean;
}

/** Share of the projects with a security breakdown that have no open Blocker or High security issue. */
export function securityPosture(point: QualityTrendPoint) {
  return point.securityProjects
    ? share(point.secureProjects ?? 0, point.securityProjects)
    : undefined;
}

/**
 * Security posture now, at the last point where it was measured, and at the start of the period. The start has no
 * posture when security was not measured then, so a change is never read from a later point than the one named.
 */
export function postureChange(trend: QualityTrendPoint[]) {
  const measured = trend.filter((point) => (point.securityProjects ?? 0) > 0);
  const last = measured[measured.length - 1];
  const start = periodStart(trend);
  return {
    measured,
    now: last && securityPosture(last),
    then: start && start !== last ? securityPosture(start) : undefined,
  };
}

/**
 * How the open security issues of the organization's main branches evolve by severity, as stacked columns, and its
 * security posture as a line over them: the share of projects with no open Blocker or High security issue, read on the
 * percentage axis on the right.
 */
export default function SecurityPostureTrend({
  className,
  trend: fullTrend,
  weekly,
}: Readonly<Props>) {
  const trend = fromFirstAnalysis(fullTrend);
  const label = (date: string) =>
    weekly
      ? translateWithParameters('analytics.activity.week_of', format(parseDate(date), 'MMM d'))
      : format(parseDate(date), 'MMM d');
  // the change is read from the full period, as on the brief, not from its first analysis
  const { measured, now: postureNow, then: postureThen } = postureChange(fullTrend);

  return (
    <ChartCard
      action={
        postureNow === undefined ? undefined : (
          <span className="sw-flex sw-items-center sw-gap-2">
            <Text isSubdued size={TextSize.Small}>
              {translate('analytics.security.posture.now')}
            </Text>
            <span className="sw-typo-semibold">{Math.round(postureNow)}%</span>
            {postureThen !== undefined && (
              <Delta
                {...toDelta(
                  postureNow - postureThen,
                  (r) => formatChange(r, ' pts'),
                  true,
                  translate('analytics.quality.since_period_start'),
                )}
              />
            )}
          </span>
        )
      }
      className={className}
      description={translate('analytics.security.posture.description')}
      title={translate('analytics.security.posture.title')}
    >
      {measured.length === 0 ? (
        <Text isSubdued>{translate('analytics.security.posture.no_data')}</Text>
      ) : (
        <ColumnTimeline
          columns={trend.map((point) => ({
            key: point.date,
            label: label(point.date),
            values: point.securityBySeverity ?? {},
          }))}
          overlay={{
            color: POSTURE_COLOR,
            format: (value) => `${Math.round(value)}%`,
            label: translate('analytics.security.posture.series'),
            max: 100,
            values: trend.map(securityPosture),
          }}
          series={SECURITY_SEVERITIES.map((severity) => ({
            color: SECURITY_SEVERITY_COLORS[severity],
            key: severity,
            label: translate('severity_impact', severity),
          }))}
        />
      )}
    </ChartCard>
  );
}
