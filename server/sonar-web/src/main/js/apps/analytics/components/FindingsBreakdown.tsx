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

import { Text } from '@sonarsource/echoes-react';
import { format } from 'date-fns';
import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { ToggleButton } from '~design-system';
import { formatMeasure } from '~sonar-aligned/helpers/measures';
import { MetricType } from '~sonar-aligned/types/metrics';
import { QualityTrendPoint, TypeSeverityCounts } from '../../../api/analytics';
import { parseDate } from '../../../helpers/dates';
import { translate, translateWithParameters } from '../../../helpers/l10n';
import { getOrgIssuesUrl, getProjectSecurityHotspots } from '../../../helpers/urls';
import { exportFileName } from '../csv';
import { REPORT_ISSUE_TYPES, countOf, matrixTable } from '../governance';
import { fromFirstAnalysis } from '../period';
import { issuesQueryInScope, useProjectScope } from '../projectScope';
import { useIsReport } from '../report';
import { SEVERITIES } from '../utils';
import BarList from './charts/BarList';
import ChartCard from './charts/ChartCard';
import { HOTSPOT_COLOR, ISSUE_TYPE_COLORS, SEVERITY_COLORS } from './charts/colors';
import Heatmap from './charts/Heatmap';
import LineTimeline from './charts/LineTimeline';
import CompactToggle from './CompactToggle';
import ExportCsvButton from './ExportCsvButton';

interface Props {
  /** Unresolved issues of main branches now, by type and severity, security hotspots to review included. */
  matrix: TypeSeverityCounts;
  organization: string;
  trend: QualityTrendPoint[];
  weekly: boolean;
}

enum DrillDown {
  SeverityFirst = 'severity',
  TypeFirst = 'type',
}

const TYPE_COLORS: Record<string, string> = {
  ...ISSUE_TYPE_COLORS,
  SECURITY_HOTSPOT: HOTSPOT_COLOR,
};

const typeLabel = (type: string) => translate('issue.type', type, 'plural');
const severityLabel = (severity: string) => translate('severity', severity);

/**
 * Open findings by severity and by issue type, security hotspots included, each drilling down into the other, with
 * the full matrix and how both trend: what remains before a release, a penetration test or a risk assessment.
 */
export default function FindingsBreakdown({
  matrix,
  organization,
  trend,
  weekly,
}: Readonly<Props>) {
  return (
    <div className="sw-grid sw-grid-cols-12 sw-gap-6 sw-mb-8">
      <DrillDownCharts matrix={matrix} organization={organization} />
      <MatrixCard matrix={matrix} organization={organization} />
      <TrendCharts trend={trend} weekly={weekly} />
    </div>
  );
}

const HOTSPOT = 'SECURITY_HOTSPOT';

function issuesUrl(organization: string, project?: string, type?: string, severity?: string) {
  return getOrgIssuesUrl(
    issuesQueryInScope(
      { issueStatuses: 'OPEN,CONFIRMED', types: type, severities: severity },
      project,
    ),
    organization,
  );
}

/**
 * Opens the issues of a type and severity. Hotspots are reviewed on a project's own page, not the issues page: with the
 * page scoped to a project they open its hotspots, which have no severity to filter on; across every project there is no
 * page to open.
 */
function openIssues(
  navigate: ReturnType<typeof useNavigate>,
  organization: string,
  project: string | undefined,
  type?: string,
  severity?: string,
) {
  if (type !== HOTSPOT) {
    navigate(issuesUrl(organization, project, type, severity));
  } else if (project !== undefined) {
    navigate(getProjectSecurityHotspots(project));
  }
}

/** The keys of the first chart: severities, or issue types. */
function primaryKeys(severityFirst: boolean): string[] {
  return severityFirst ? [...SEVERITIES] : [...REPORT_ISSUE_TYPES];
}

/** The keys of the breakdown of a primary item: issue types, or severities. */
function secondaryKeys(severityFirst: boolean): string[] {
  return severityFirst ? [...REPORT_ISSUE_TYPES] : [...SEVERITIES];
}

/** The color of a severity, or of an issue type. */
function keyColor(isSeverity: boolean, key: string) {
  return isSeverity ? SEVERITY_COLORS[key] : TYPE_COLORS[key];
}

/** The label of a severity, or of an issue type. */
function keyLabel(isSeverity: boolean, key: string) {
  return isSeverity ? severityLabel(key) : typeLabel(key);
}

/** [type, severity] for a primary key. */
function pair(severityFirst: boolean, key: string): [string | undefined, string | undefined] {
  return severityFirst ? [undefined, key] : [key, undefined];
}

/** [type, severity] for a key of the breakdown of the current primary item. */
function breakdownPair(severityFirst: boolean, key: string, current: string): [string, string] {
  return severityFirst ? [key, current] : [current, key];
}

/** The bars of the first chart: open findings by severity, or by issue type. */
function primaryItems(matrix: TypeSeverityCounts, severityFirst: boolean) {
  return primaryKeys(severityFirst).map((key) => ({
    color: keyColor(severityFirst, key),
    key,
    label: keyLabel(severityFirst, key),
    value: countOf(matrix, ...pair(severityFirst, key)),
  }));
}

/** The bars of the breakdown of the current primary item. */
function breakdownItems(matrix: TypeSeverityCounts, severityFirst: boolean, current: string) {
  return secondaryKeys(severityFirst).map((key) => {
    const [type, severity] = breakdownPair(severityFirst, key, current);
    return {
      color: keyColor(!severityFirst, key),
      key,
      label: keyLabel(!severityFirst, key),
      value: countOf(matrix, type, severity),
    };
  });
}

/** Switches the first chart between severities and issue types. */
function DrillDownToggle({
  mode,
  onChange,
}: Readonly<{ mode: DrillDown; onChange: (value: DrillDown) => void }>) {
  return (
    <CompactToggle>
      <ToggleButton
        label={translate('analytics.governance.security.drill_down')}
        onChange={onChange}
        options={[
          {
            label: translate('analytics.governance.security.by_severity.short'),
            value: DrillDown.SeverityFirst,
          },
          {
            label: translate('analytics.governance.security.by_type.short'),
            value: DrillDown.TypeFirst,
          },
        ]}
        value={mode}
      />
    </CompactToggle>
  );
}

function DrillDownCharts({
  matrix,
  organization,
}: Readonly<{ matrix: TypeSeverityCounts; organization: string }>) {
  const isReport = useIsReport();
  const [mode, setMode] = React.useState(DrillDown.SeverityFirst);
  const [selected, setSelected] = React.useState<string>();
  const severityFirst = mode === DrillDown.SeverityFirst;
  // Until a bar is picked, the breakdown shows the first item with findings rather than an empty card.
  const current =
    selected ??
    primaryKeys(severityFirst).find((key) => countOf(matrix, ...pair(severityFirst, key)));

  const changeMode = (value: DrillDown) => {
    setMode(value);
    setSelected(undefined);
  };

  return (
    <>
      <ChartCard
        asOfToday
        action={isReport ? undefined : <DrillDownToggle mode={mode} onChange={changeMode} />}
        className="sw-col-span-6"
        description={translate(
          severityFirst
            ? 'analytics.governance.security.by_severity.description'
            : 'analytics.governance.security.by_type.description',
        )}
        title={translate(
          severityFirst
            ? 'analytics.governance.security.by_severity'
            : 'analytics.governance.security.by_type',
        )}
      >
        <BarList
          items={primaryItems(matrix, severityFirst)}
          onSelect={setSelected}
          selectedKey={current}
        />
      </ChartCard>

      <BreakdownCard
        current={current}
        matrix={matrix}
        organization={organization}
        severityFirst={severityFirst}
      />
    </>
  );
}

/** The breakdown of the current primary item by the other dimension, each bar opening its issues. */
function BreakdownCard({
  current,
  matrix,
  organization,
  severityFirst,
}: Readonly<{
  current?: string;
  matrix: TypeSeverityCounts;
  organization: string;
  severityFirst: boolean;
}>) {
  const navigate = useNavigate();
  const project = useProjectScope();
  return (
    <ChartCard
      asOfToday
      className="sw-col-span-6"
      description={translate('analytics.governance.security.breakdown.description')}
      title={
        current === undefined
          ? translate('analytics.governance.security.breakdown')
          : translateWithParameters(
              'analytics.governance.security.breakdown_of',
              keyLabel(severityFirst, current),
            )
      }
    >
      {current === undefined ? (
        <Text isSubdued>{translate('analytics.chart.no_issues')}</Text>
      ) : (
        <BarList
          items={breakdownItems(matrix, severityFirst, current)}
          onSelect={(key) =>
            openIssues(
              navigate,
              organization,
              project,
              ...breakdownPair(severityFirst, key, current),
            )
          }
        />
      )}
    </ChartCard>
  );
}

function MatrixCard({
  matrix,
  organization,
}: Readonly<{ matrix: TypeSeverityCounts; organization: string }>) {
  const navigate = useNavigate();
  const project = useProjectScope();
  const table = () =>
    matrixTable(matrix, typeLabel, severityLabel, translate('analytics.governance.total'));
  return (
    <ChartCard
      asOfToday
      action={
        <ExportCsvButton
          fileName={exportFileName('open-findings-by-type-and-severity', organization)}
          getTable={table}
        />
      }
      className="sw-col-span-12"
      description={translate('analytics.governance.security.matrix.description')}
      title={translate('analytics.governance.security.matrix')}
    >
      <Heatmap
        columns={SEVERITIES.map((severity) => ({ key: severity, label: severityLabel(severity) }))}
        isSelectable={(type) => type !== HOTSPOT || project !== undefined}
        onSelect={(type, severity) => openIssues(navigate, organization, project, type, severity)}
        rows={REPORT_ISSUE_TYPES.map((type) => ({ key: type, label: typeLabel(type) }))}
        values={Object.fromEntries(
          REPORT_ISSUE_TYPES.map((type) => [
            type,
            Object.fromEntries(
              SEVERITIES.map((severity) => [severity, countOf(matrix, type, severity)]),
            ),
          ]),
        )}
      />
    </ChartCard>
  );
}

function TrendCharts({
  trend: fullTrend,
  weekly,
}: Readonly<{ trend: QualityTrendPoint[]; weekly: boolean }>) {
  const trend = fromFirstAnalysis(fullTrend);
  const label = (date: string) =>
    weekly
      ? translateWithParameters('analytics.activity.week_of', format(parseDate(date), 'MMM d'))
      : format(parseDate(date), 'MMM d');
  const hasHistory = trend.some(({ bySeverity, projects }) => projects > 0 && bySeverity);
  const formatValue = (value: number) => formatMeasure(value, MetricType.ShortInteger);

  const chart = (
    keys: readonly string[],
    values: (point: QualityTrendPoint) => Record<string, number> | undefined,
    colors: Record<string, string>,
    keyLabel: (key: string) => string,
  ) =>
    hasHistory ? (
      <LineTimeline
        formatValue={formatValue}
        points={trend.map((point) => ({
          key: point.date,
          label: label(point.date),
          values: Object.fromEntries(keys.map((key) => [key, values(point)?.[key]])),
        }))}
        series={keys.map((key) => ({ color: colors[key], key, label: keyLabel(key) }))}
      />
    ) : (
      <Text isSubdued>{translate('analytics.quality.no_history')}</Text>
    );

  return (
    <>
      <ChartCard
        className="sw-col-span-6"
        description={translate('analytics.governance.security.severity_trend.description')}
        title={translate('analytics.governance.security.severity_trend')}
      >
        {chart(SEVERITIES, (point) => point.bySeverity, SEVERITY_COLORS, severityLabel)}
      </ChartCard>
      <ChartCard
        className="sw-col-span-6"
        description={translate('analytics.governance.security.type_trend.description')}
        title={translate('analytics.governance.security.type_trend')}
      >
        {chart(REPORT_ISSUE_TYPES, (point) => point.byType, TYPE_COLORS, typeLabel)}
      </ChartCard>
    </>
  );
}
