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
  IconBug,
  IconError,
  IconSecurityFinding,
  IconVulnerability,
  LinkStandalone,
  Text,
} from '@sonarsource/echoes-react';
import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { ContentCell, NumericalCell, Table, TableRow } from '~design-system';
import { formatMeasure } from '~sonar-aligned/helpers/measures';
import { MetricType } from '~sonar-aligned/types/metrics';
import {
  QualityTrendPoint,
  SecurityRemediation,
  TypeSeverityCounts,
  getQualityTrend,
  getSecurityRemediation,
} from '../../../api/analytics';
import { OrganizationHealth, getOrganizationHealth } from '../../../api/codescan-analytics';
import { searchIssues } from '../../../api/issues';
import { translate, translateWithParameters } from '../../../helpers/l10n';
import { getComponentIssuesUrl } from '../../../helpers/urls';
import { formatChange, getChange } from '../activity';
import { CsvTable, exportFileName } from '../csv';
import { countOf } from '../governance';
import { fetchCurrentIssues, periodStart, usePeriodEnd, withCurrent } from '../period';
import { healthInScope, scopeParam, useProjectScope, useScopedIssuesUrl } from '../projectScope';
import { AgeBucket, IMPACT_SEVERITIES, SLA_SEVERITIES, getAgeBuckets } from '../quality';
import { AnalyticsSection, sectionId } from '../report';
import { periodRequest } from '../useLoaded';
import BarList from './charts/BarList';
import ChartCard from './charts/ChartCard';
import { HOTSPOT_COLOR, MAGNITUDE_COLOR, STATUS_COLORS, tint } from './charts/colors';
import { toDelta } from './charts/Delta';
import { DashboardSkeleton, LoadError, SkeletonBlock, useRetry } from './DashboardStates';
import ExportCsvButton from './ExportCsvButton';
import FindingsBreakdown from './FindingsBreakdown';
import SecurityRemediationPanel from './SecurityRemediationPanel';
import StatTile from './StatTile';

interface Props {
  organization: string;
  period: number;
}

const OPEN = 'OPEN,CONFIRMED';
const TOP_RULES = 10;
/** Message keys shared by the tables and their CSV export; an age label takes the bucket's key. */
const SEVERITY_LABEL = 'analytics.quality.severity';
const AGE_LABEL = 'analytics.quality.age';

interface RiskData {
  ageMatrix: Array<{ bucket: AgeBucket; counts: Record<string, number> }>;
  languages: Array<{ count: number; key: string; name: string }>;
  /** Unresolved issues of main branches now, security hotspots to review included. */
  matrix: TypeSeverityCounts;
  rules: Array<{ count: number; key: string; name: string }>;
  security: SecurityRemediation;
  /** Main branches over the period, the last point being now. */
  trend: QualityTrendPoint[];
}

function facetOf(response: Awaited<ReturnType<typeof searchIssues>> | undefined, property: string) {
  if (!response) {
    throw new Error('Issue search failed');
  }
  return response.facets.find((facet) => facet.property === property)?.values ?? [];
}

async function fetchRiskData(
  organization: string,
  days: number,
  project?: string,
  end?: string,
): Promise<RiskData> {
  const request = { organization, ...periodRequest(days, end), ...scopeParam(project) };
  // the issue searches take the project as their projects filter
  const issueScope = project === undefined ? {} : { projects: project };
  const buckets = getAgeBuckets(new Date());

  const [trend, current, security, rulesAndLanguages, ...ages] = await Promise.all([
    getQualityTrend(request),
    fetchCurrentIssues(organization, project),
    getSecurityRemediation(request),
    searchIssues({
      organization,
      ...issueScope,
      issueStatuses: OPEN,
      facets: 'rules,languages',
      additionalFields: 'rules,languages',
      ps: 1,
    }),
    ...buckets.map((bucket) =>
      searchIssues({
        organization,
        ...issueScope,
        issueStatuses: OPEN,
        impactSoftwareQualities: 'SECURITY',
        facets: 'impactSeverities',
        createdAfter: bucket.createdAfter,
        createdBefore: bucket.createdBefore,
        ps: 1,
      }),
    ),
  ]);

  const ruleNames = new Map(
    ((rulesAndLanguages?.rules ?? []) as Array<{ key: string; name: string }>).map((r) => [
      r.key,
      r.name,
    ]),
  );
  const languageNames = new Map(
    (rulesAndLanguages?.languages ?? []).map((l: { key: string; name: string }) => [l.key, l.name]),
  );

  return {
    // a range that ended in the past keeps its own last point: today's counts belong to no day of it
    trend: end === undefined ? withCurrent(trend.timeline, current) : trend.timeline,
    matrix: current.matrix,
    security,
    rules: facetOf(rulesAndLanguages, 'rules')
      .slice(0, TOP_RULES)
      .map(({ val, count }) => ({ key: val, count, name: ruleNames.get(val) ?? val })),
    languages: facetOf(rulesAndLanguages, 'languages')
      .filter(({ count }) => count > 0)
      .map(({ val, count }) => ({ key: val, count, name: languageNames.get(val) ?? val })),
    ageMatrix: buckets.map((bucket, i) => ({
      bucket,
      counts: Object.fromEntries(
        facetOf(ages[i], 'impactSeverities').map(({ val, count }) => [val, count]),
      ),
    })),
  };
}

/**
 * Where the risk is: open findings by severity and type with their trends, how fast security issues get fixed against
 * their SLA, how old the open ones are, and which rules and technologies raise the most issues.
 */
export default function QualityDashboard({ organization, period }: Readonly<Props>) {
  const project = useProjectScope();
  const end = usePeriodEnd();
  const [data, setData] = React.useState<RiskData>();

  const reloadSecurity = (slaDays: Record<string, number>) =>
    getSecurityRemediation({
      organization,
      ...periodRequest(period, end),
      ...scopeParam(project),
      slaDays,
    }).then((security) => {
      setData((current) => (current === undefined ? current : { ...current, security }));
    });
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(false);
  const [attempt, retry] = useRetry();

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    fetchRiskData(organization, period, project, end).then(
      (result) => {
        if (active) {
          setData(result);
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

  return (
    <>
      {error && (
        <LoadError
          message={translate('analytics.risk.load_error')}
          onRetry={retry}
          retrying={loading}
        />
      )}

      {data === undefined ? (
        loading && <RiskSkeleton />
      ) : (
        <div aria-busy={loading} className={loading ? 'sw-opacity-50' : undefined}>
          <RiskTiles data={data} organization={organization} />
          <div id={sectionId(AnalyticsSection.Findings)}>
            <FindingsBreakdown
              matrix={data.matrix}
              organization={organization}
              trend={data.trend}
              weekly={period > 31}
            />
          </div>
          <div id={sectionId(AnalyticsSection.Remediation)} />
          <SecurityRemediationPanel
            data={data.security}
            onSlaSave={reloadSecurity}
            organization={organization}
            weekly={period > 31}
          />
          <RootCauseCharts data={data} organization={organization} />
          <RootCauses organization={organization} />
        </div>
      )}
    </>
  );
}

function RiskTiles({ data, organization }: Readonly<{ data: RiskData; organization: string }>) {
  const scopedIssuesUrl = useScopedIssuesUrl();
  const navigate = useNavigate();
  const integer = (value: number) => formatMeasure(value, MetricType.Integer);
  const first = periodStart(data.trend);
  const last = data.trend[data.trend.length - 1];
  const sinceStart = translate('analytics.quality.since_period_start');
  const change = (now?: number, then?: number) => {
    const value = getChange(now, then);
    return value === undefined
      ? undefined
      : toDelta(value, (r) => formatChange(r), false, sinceStart);
  };
  const highSeverity =
    countOf(data.matrix, undefined, 'BLOCKER') +
    countOf(data.matrix, undefined, 'CRITICAL') -
    countOf(data.matrix, 'SECURITY_HOTSPOT', 'BLOCKER') -
    countOf(data.matrix, 'SECURITY_HOTSPOT', 'CRITICAL');
  const hotspots = countOf(data.matrix, 'SECURITY_HOTSPOT');

  return (
    <div className="sw-grid sw-grid-cols-2 sm:sw-grid-cols-4 sw-gap-4 sw-mb-6">
      <StatTile
        color={MAGNITUDE_COLOR}
        delta={change(last?.openIssues, first?.openIssues)}
        icon={<IconBug />}
        info={translate('analytics.quality.open_issues.info')}
        label={translate('analytics.quality.open_issues')}
        onClick={() => navigate(scopedIssuesUrl({ issueStatuses: OPEN }, organization))}
        trend={data.trend.map(({ openIssues }) => openIssues)}
      >
        {last ? integer(last.openIssues) : '-'}
      </StatTile>
      <StatTile
        color={STATUS_COLORS.danger}
        delta={change(last?.vulnerabilities, first?.vulnerabilities)}
        icon={<IconVulnerability />}
        info={translate('analytics.quality.vulnerabilities.info')}
        label={translate('analytics.quality.vulnerabilities')}
        onClick={() =>
          navigate(scopedIssuesUrl({ issueStatuses: OPEN, types: 'VULNERABILITY' }, organization))
        }
        trend={data.trend.map(({ vulnerabilities }) => vulnerabilities)}
      >
        {last ? integer(last.vulnerabilities) : '-'}
      </StatTile>
      <StatTile
        color={highSeverity > 0 ? STATUS_COLORS.danger : STATUS_COLORS.success}
        footnote={translate('analytics.risk.high_severity.footnote')}
        icon={<IconError />}
        info={translate('analytics.risk.high_severity.info')}
        label={translate('analytics.risk.high_severity')}
        onClick={() =>
          navigate(
            scopedIssuesUrl({ issueStatuses: OPEN, severities: 'BLOCKER,CRITICAL' }, organization),
          )
        }
      >
        {integer(highSeverity)}
      </StatTile>
      <StatTile
        color={HOTSPOT_COLOR}
        footnote={translate('analytics.risk.hotspots.footnote')}
        icon={<IconSecurityFinding />}
        info={translate('analytics.risk.hotspots.info')}
        label={translate('analytics.risk.hotspots')}
        trend={data.trend.map(({ byType }) => byType?.SECURITY_HOTSPOT)}
      >
        {integer(hotspots)}
      </StatTile>
    </div>
  );
}

function ageTable(matrix: RiskData['ageMatrix']): CsvTable {
  return {
    header: [
      translate(SEVERITY_LABEL),
      ...matrix.map(({ bucket }) => translate(AGE_LABEL, bucket.key)),
    ],
    rows: IMPACT_SEVERITIES.map((severity) => [
      translate('severity_impact', severity),
      ...matrix.map(({ counts }) => counts[severity] ?? 0),
    ]),
  };
}

function RootCauseCharts({
  data,
  organization,
}: Readonly<{ data: RiskData; organization: string }>) {
  const scopedIssuesUrl = useScopedIssuesUrl();
  const navigate = useNavigate();
  const counted = (items: RiskData['rules'], title: string): CsvTable => ({
    header: [title, translate('analytics.quality.issues')],
    rows: items.map(({ count, name }) => [name, count]),
  });

  return (
    <div className="sw-grid sw-grid-cols-12 sw-gap-6 sw-mb-8">
      <ChartCard
        asOfToday
        action={
          <ExportCsvButton
            fileName={exportFileName('open-security-issues-by-age', organization)}
            getTable={() => ageTable(data.ageMatrix)}
          />
        }
        className="sw-col-span-12"
        description={translateWithParameters(
          'analytics.quality.security_age.description',
          SLA_SEVERITIES.length,
        )}
        title={translate('analytics.quality.security_age')}
      >
        <SecurityAgeTable matrix={data.ageMatrix} organization={organization} />
      </ChartCard>

      <ChartCard
        asOfToday
        action={
          <ExportCsvButton
            fileName={exportFileName('most-frequent-rules', organization)}
            getTable={() => counted(data.rules, translate('analytics.quality.rule'))}
          />
        }
        className="sw-col-span-12 sm:sw-col-span-7"
        description={translate('analytics.quality.top_rules.description')}
        title={translate('analytics.quality.top_rules')}
      >
        {data.rules.length > 0 ? (
          <BarList
            items={data.rules.map(({ count, key, name }) => ({
              color: MAGNITUDE_COLOR,
              key,
              label: name,
              value: count,
            }))}
            onSelect={(rule) =>
              navigate(scopedIssuesUrl({ issueStatuses: OPEN, rules: rule }, organization))
            }
          />
        ) : (
          <Text isSubdued>{translate('analytics.chart.no_issues')}</Text>
        )}
      </ChartCard>

      <ChartCard
        asOfToday
        action={
          <ExportCsvButton
            fileName={exportFileName('open-issues-by-technology', organization)}
            getTable={() => counted(data.languages, translate('analytics.risk.technology'))}
          />
        }
        className="sw-col-span-12 sm:sw-col-span-5"
        description={translate('analytics.quality.languages.description')}
        title={translate('analytics.quality.languages')}
      >
        {data.languages.length > 0 ? (
          <BarList
            items={data.languages.map(({ count, key, name }) => ({
              color: MAGNITUDE_COLOR,
              key,
              label: name,
              value: count,
            }))}
            onSelect={(language) =>
              navigate(scopedIssuesUrl({ issueStatuses: OPEN, languages: language }, organization))
            }
          />
        ) : (
          <Text isSubdued>{translate('analytics.chart.no_issues')}</Text>
        )}
      </ChartCard>
    </div>
  );
}

const AGE_COLUMNS = ['24%', '19%', '19%', '19%', '19%'];

function SecurityAgeTable({
  matrix,
  organization,
}: Readonly<{ matrix: RiskData['ageMatrix']; organization: string }>) {
  const scopedIssuesUrl = useScopedIssuesUrl();
  return (
    <Table
      className="sw-table-fixed"
      columnCount={AGE_COLUMNS.length}
      columnWidths={AGE_COLUMNS}
      header={
        <TableRow>
          <ContentCell>{translate(SEVERITY_LABEL)}</ContentCell>
          {matrix.map(({ bucket }) => (
            <ContentCell className="sw-justify-center sw-text-center" key={bucket.key}>
              {translate(AGE_LABEL, bucket.key)}
            </ContentCell>
          ))}
        </TableRow>
      }
    >
      {IMPACT_SEVERITIES.map((severity) => (
        <TableRow key={severity}>
          <ContentCell>{translate('severity_impact', severity)}</ContentCell>
          {matrix.map(({ bucket, counts }) => {
            const count = counts[severity] ?? 0;
            const breach = bucket.pastSla && SLA_SEVERITIES.includes(severity) && count > 0;
            return (
              <ContentCell
                className="sw-justify-center sw-text-center"
                key={bucket.key}
                style={breach ? { backgroundColor: tint(STATUS_COLORS.danger, 12) } : undefined}
              >
                {count > 0 ? (
                  <LinkStandalone
                    aria-label={`${translate('severity_impact', severity)}, ${translate(AGE_LABEL, bucket.key)}: ${count}`}
                    to={scopedIssuesUrl(
                      {
                        issueStatuses: OPEN,
                        impactSoftwareQualities: 'SECURITY',
                        impactSeverities: severity,
                        createdAfter: bucket.createdAfter,
                        createdBefore: bucket.createdBefore,
                      },
                      organization,
                    )}
                  >
                    {formatMeasure(count, MetricType.Integer)}
                  </LinkStandalone>
                ) : (
                  '0'
                )}
              </ContentCell>
            );
          })}
        </TableRow>
      ))}
    </Table>
  );
}

/**
 * The biggest root causes found by AI debt analysis, across projects. Optional: hidden when no project has one,
 * or when CodeScan's own services do not answer.
 */
function RootCauses({ organization }: Readonly<{ organization: string }>) {
  const project = useProjectScope();
  const [causes, setCauses] = React.useState<OrganizationHealth['rootCauses']>([]);

  React.useEffect(() => {
    let active = true;
    getOrganizationHealth(organization).then(
      (health) => active && setCauses(healthInScope(health, project).rootCauses),
      () => active && setCauses([]),
    );
    return () => {
      active = false;
    };
  }, [organization, project]);

  if (causes.length === 0) {
    return null;
  }
  return (
    <ChartCard
      asOfToday
      className="sw-mb-8"
      description={translate('analytics.quality.root_causes.description')}
      title={translate('analytics.quality.root_causes')}
    >
      <Table
        className="sw-table-fixed"
        columnCount={ROOT_CAUSE_COLUMNS.length}
        columnWidths={ROOT_CAUSE_COLUMNS}
        header={
          <TableRow>
            <ContentCell>{translate('analytics.quality.root_cause')}</ContentCell>
            <ContentCell>{translate('analytics.table.project')}</ContentCell>
            <NumericalCell>{translate('analytics.quality.issues')}</NumericalCell>
            <NumericalCell>{translate('analytics.quality.effort')}</NumericalCell>
          </TableRow>
        }
      >
        {causes.map((cause) => (
          <TableRow key={`${cause.projectKey}-${cause.title}`}>
            <ContentCell>
              <span className="sw-flex sw-flex-col">
                <Text className="sw-typo-semibold">{cause.title}</Text>
                <Text isSubdued>
                  {translate(SEVERITY_LABEL)}: {cause.severity}
                </Text>
              </span>
            </ContentCell>
            <ContentCell>
              <LinkStandalone to={getComponentIssuesUrl(cause.projectKey, { issueStatuses: OPEN })}>
                {cause.projectKey}
              </LinkStandalone>
            </ContentCell>
            <NumericalCell>{formatMeasure(cause.issueCount, MetricType.Integer)}</NumericalCell>
            <NumericalCell>
              {translateWithParameters(
                'analytics.quality.hours',
                Math.round(cause.effortMinutes / 60),
              )}
            </NumericalCell>
          </TableRow>
        ))}
      </Table>
    </ChartCard>
  );
}

const ROOT_CAUSE_COLUMNS = ['46%', '26%', '14%', '14%'];

/** The shape of the tab while it loads: the four tiles, then the breakdown and remediation charts. */
function RiskSkeleton() {
  return (
    <DashboardSkeleton>
      <div className="sw-grid sw-grid-cols-2 sm:sw-grid-cols-4 sw-gap-4 sw-mb-6">
        {[0, 1, 2, 3].map((i) => (
          <SkeletonBlock key={i} style={{ height: 132 }} />
        ))}
      </div>
      <SkeletonBlock className="sw-mb-6" style={{ height: 360 }} />
      <SkeletonBlock className="sw-mb-6" style={{ height: 320 }} />
      <div className="sw-grid sw-grid-cols-12 sw-gap-6">
        <SkeletonBlock className="sw-col-span-12 sm:sw-col-span-7" style={{ height: 280 }} />
        <SkeletonBlock className="sw-col-span-12 sm:sw-col-span-5" style={{ height: 280 }} />
      </div>
    </DashboardSkeleton>
  );
}
