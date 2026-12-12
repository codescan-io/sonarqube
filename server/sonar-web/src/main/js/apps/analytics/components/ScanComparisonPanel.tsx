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
  Button,
  ButtonVariety,
  IconArrowDownRight,
  IconArrowRight,
  IconArrowUpRight,
  IconBug,
  IconCheckCircle,
  IconProject,
  IconWarning,
  InputSize,
  LinkStandalone,
  Select,
  SelectAsync,
  Text,
  TextSize,
} from '@sonarsource/echoes-react';
import { format } from 'date-fns';
import * as React from 'react';
import {
  Card,
  ContentCell,
  FlagMessage,
  NumericalCell,
  Spinner,
  Table,
  TableRow,
  ToggleButton,
} from '~design-system';
import { formatMeasure } from '~sonar-aligned/helpers/measures';
import { MetricType } from '~sonar-aligned/types/metrics';
import {
  AnalyticsIssue,
  AnalyticsPaging,
  ScanChange,
  ScanComparison,
  ScanComparisonRequest,
  ScanList,
  getScanComparison,
  getScanComparisonChanges,
  getScanComparisonIssues,
} from '../../../api/analytics';
import { searchProjects } from '../../../api/components';
import { getProjectActivity } from '../../../api/projectActivity';
import DateFormatter from '../../../components/intl/DateFormatter';
import { parseDate } from '../../../helpers/dates';
import { translate, translateWithParameters } from '../../../helpers/l10n';
import { getComponentIssuesUrl } from '../../../helpers/urls';
import { Analysis } from '../../../types/project-activity';
import { CsvTable, exportFileName, fetchAllPages } from '../csv';
import { countOf, scanChangesTable, scanIssuesTable, userLabel } from '../governance';
import { useProjectScope } from '../projectScope';
import { useIsReport } from '../report';
import { scrollBelowHeader } from '../scroll';
import { SEVERITIES } from '../utils';
import ChartCard from './charts/ChartCard';
import { MAGNITUDE_COLOR, STATUS_COLORS } from './charts/colors';
import CompactToggle from './CompactToggle';
import ExportCsvButton from './ExportCsvButton';
import Pagination, { PAGE_SIZES } from './Pagination';
import StatTile from './StatTile';

const ANALYSES_SHOWN = 100;
const PROJECTS_SHOWN = 20;
/** Rows of each list in the PDF, where nothing can be paged: the CSV export has all of them. */
const REPORT_ROWS = 25;
const ISSUE_COLUMNS = ['36%', '30%', '11%', '11%', '12%'];
const CHANGE_COLUMNS = ['32%', '26%', '16%', '14%', '12%'];
/** Counts where a lower value is better: a drop shows in green. */
const LOWER_IS_BETTER = new Set([
  'violations',
  'bugs',
  'vulnerabilities',
  'code_smells',
  'security_hotspots',
  'blocker_violations',
  'critical_violations',
  'major_violations',
  'minor_violations',
  'info_violations',
]);

const SCAN_LISTS = [
  ScanList.New,
  ScanList.Remediated,
  ScanList.SeverityChanges,
  ScanList.ExceptionChanges,
];

// What scanners send when the build gives no version.
const NO_VERSION = 'not provided';

function versionOf(analysis: { projectVersion?: string }) {
  return analysis.projectVersion && analysis.projectVersion !== NO_VERSION
    ? analysis.projectVersion
    : undefined;
}

function analysisLabel(analysis: Analysis) {
  const version = versionOf(analysis);
  return `${format(parseDate(analysis.date), 'PPp')}${version ? ` · ${version}` : ''}`;
}

/** A column title for an analysis: its version when it has one, with its date. */
function columnLabel(analysis: ScanComparison['base']) {
  const date = format(parseDate(analysis.date), 'PPp');
  const version = versionOf(analysis);
  return version ? `${version} · ${date}` : date;
}

/** Which project and analyses are compared; null until picked. No current analysis means the latest one. */
export interface ScanSelection {
  base: string | null;
  current: string | null;
  project: string | null;
}

export const NO_SCAN_SELECTION: ScanSelection = { base: null, current: null, project: null };

interface Props {
  onSelectionChange?: (selection: ScanSelection) => void;
  organization: string;
  /** The selection to start from, such as the one on screen when the PDF report is made. */
  selection?: ScanSelection;
}

type ProjectOption = { label: string; value: string };

/** The project search filter: a query of fewer than two characters lists any project. */
function projectFilter(query: string) {
  return query.length >= 2 ? `query = "${query.replace(/"/g, '')}"` : undefined;
}

/** The selection with the analysis before the latest one as base, when its project is still picked with no base. */
function withDefaultBase(latest: ScanSelection, project: string, analyses: Analysis[]) {
  if (latest.project !== project || latest.base !== null) {
    return undefined;
  }
  return { ...latest, base: analyses[1]?.key ?? null };
}

/** The projects to pick from, searched by name: only the answer to the latest query is shown. */
function useProjectSearch(organization: string, isReport: boolean) {
  const [projects, setProjects] = React.useState<ProjectOption[]>([]);
  const searchRequest = React.useRef(0);

  const search = React.useCallback(
    (query: string) => {
      // only the answer to the latest query is shown, whatever order the answers come back in
      searchRequest.current += 1;
      const request = searchRequest.current;
      const show = (found: ProjectOption[]) => {
        if (request === searchRequest.current) {
          setProjects(found);
        }
      };
      searchProjects({
        organization,
        filter: projectFilter(query),
        ps: PROJECTS_SHOWN,
      }).then(
        ({ components }) => show(components.map((c) => ({ label: c.name, value: c.key }))),
        () => show([]),
      );
    },
    [organization],
  );

  React.useEffect(() => {
    if (!isReport) {
      search('');
    }
  }, [isReport, search]);

  return { projects, search };
}

/**
 * The analyses of the picked project. Once they load, the analysis before the latest one becomes the base, unless the
 * user picked another project or a base in the meantime.
 */
function useProjectAnalyses(
  project: string | null,
  selectionRef: React.MutableRefObject<ScanSelection>,
  setSelection: (selection: ScanSelection) => void,
  onSelectionChange?: (selection: ScanSelection) => void,
) {
  const [analyses, setAnalyses] = React.useState<Analysis[]>([]);

  React.useEffect(() => {
    setAnalyses([]);
    if (!project) {
      return undefined;
    }
    // the answer for a project the user has since left is dropped
    let active = true;
    getProjectActivity({ project, ps: ANALYSES_SHOWN }).then(
      (result) => {
        if (!active) {
          return;
        }
        setAnalyses(result.analyses);
        // the analysis before the latest one is the usual question: what did the last scan change
        const next = withDefaultBase(selectionRef.current, project, result.analyses);
        if (next) {
          setSelection(next);
          onSelectionChange?.(next);
        }
      },
      () => {
        if (active) {
          setAnalyses([]);
        }
      },
    );
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the project changes
  }, [project]);

  return analyses;
}

/** The comparison of the picked analyses, reloaded whenever the selection changes. */
function useComparison(
  organization: string,
  project: string | null,
  base: string | null,
  current: string | null,
) {
  const [comparison, setComparison] = React.useState<ScanComparison>();
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(false);

  React.useEffect(() => {
    if (!project || !base) {
      // nothing to compare: a comparison still on its way for the previous selection is dropped, so it stops loading
      setComparison(undefined);
      setLoading(false);
      setError(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError(false);
    getScanComparison({
      organization,
      project,
      baseAnalysis: base,
      analysis: current ?? undefined,
    }).then(
      (result) => {
        if (active) {
          setComparison(result);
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
  }, [organization, project, base, current]);

  return { comparison, error, loading };
}

/**
 * Compares the latest analysis of a project, or any analysis, with any earlier one: what moved, which findings are new,
 * which were remediated, and which were reclassified or excepted in between. Each list is paged by the server, so a
 * comparison of thousands of findings stays quick, and exports in full as CSV.
 */
export default function ScanComparisonPanel({
  onSelectionChange,
  organization,
  selection: initialSelection = NO_SCAN_SELECTION,
}: Readonly<Props>) {
  const isReport = useIsReport();
  // Scoped to one project, the page compares that project's scans: its own project picker gives way to the page's.
  const scope = useProjectScope();
  const [selection, setSelection] = React.useState<ScanSelection>(() =>
    scope === undefined || initialSelection.project === scope
      ? initialSelection
      : { base: null, current: null, project: scope },
  );
  const { base, current, project } = selection;
  // The latest selection, for answers that arrive after the user picked something else
  const selectionRef = React.useRef(selection);
  selectionRef.current = selection;
  const { projects, search } = useProjectSearch(organization, isReport);
  const analyses = useProjectAnalyses(project, selectionRef, setSelection, onSelectionChange);
  const { comparison, error, loading } = useComparison(organization, project, base, current);

  const update = (changes: Partial<ScanSelection>) => {
    const next = { ...selection, ...changes };
    setSelection(next);
    onSelectionChange?.(next);
  };

  return (
    <section>
      {!isReport && (
        <ScanPicker
          analyses={analyses}
          onSearch={search}
          onUpdate={update}
          projectLocked={scope !== undefined}
          projects={projects}
          selection={selection}
        />
      )}

      <ScanMessages
        analysisCount={analyses.length}
        error={error}
        isReport={isReport}
        project={project}
      />
      {comparison === undefined ? (
        <Spinner loading={loading} />
      ) : (
        <div aria-busy={loading} className={loading ? 'sw-opacity-50' : undefined}>
          <ComparisonView
            comparison={comparison}
            organization={organization}
            request={{
              organization,
              project: comparison.project.key,
              baseAnalysis: comparison.base.key,
              analysis: comparison.analysis.key,
            }}
          />
        </div>
      )}
    </section>
  );
}

/** The analyses to compare with: the ones before the current analysis, or before the latest one when none is picked. */
function olderAnalysesThan(analyses: Analysis[], current: string | null) {
  const currentDate = analyses.find((a) => a.key === current)?.date ?? analyses[0]?.date;
  return analyses.filter((a) => !currentDate || a.date < currentDate);
}

/** The analyses to compare, the latest one labelled as such. */
function currentAnalysisOptions(analyses: Analysis[]) {
  return analyses.map((a, i) => ({
    label:
      i === 0
        ? translateWithParameters('analytics.governance.scan.latest', analysisLabel(a))
        : analysisLabel(a),
    value: a.key,
  }));
}

/** The project, base analysis and compared analysis pickers. */
function ScanPicker({
  analyses,
  onSearch,
  onUpdate,
  projectLocked,
  projects,
  selection,
}: Readonly<{
  analyses: Analysis[];
  onSearch: (query: string) => void;
  onUpdate: (changes: Partial<ScanSelection>) => void;
  /** The page is scoped to the selection's project: it is picked at the top of the page, not here. */
  projectLocked: boolean;
  projects: ProjectOption[];
  selection: ScanSelection;
}>) {
  const { base, current, project } = selection;
  const olderAnalyses = olderAnalysesThan(analyses, current);
  return (
    <Card className="sw-flex sw-flex-wrap sw-items-end sw-gap-4 sw-mb-6">
      {!projectLocked && (
        <SelectAsync
          className="sw-w-abs-300"
          data={projects}
          label={translate('analytics.governance.scan.project')}
          onChange={(value) => onUpdate({ project: value, base: null, current: null })}
          onSearch={onSearch}
          placeholder={translate('analytics.governance.scan.project.placeholder')}
          size={InputSize.Large}
          value={project}
          valueIcon={<IconProject />}
        />
      )}
      <Select
        className="sw-w-abs-300"
        data={olderAnalyses.map((a) => ({ label: analysisLabel(a), value: a.key }))}
        isDisabled={olderAnalyses.length === 0}
        isNotClearable
        label={translate('analytics.governance.scan.base')}
        onChange={(value) => onUpdate({ base: value })}
        size={InputSize.Large}
        value={base}
      />
      <Arrow aria-hidden>
        <IconArrowRight />
      </Arrow>
      <Select
        className="sw-w-abs-300"
        data={currentAnalysisOptions(analyses)}
        isDisabled={analyses.length === 0}
        label={translate('analytics.governance.scan.current')}
        onChange={(value) => onUpdate({ current: value })}
        placeholder={translate('analytics.governance.scan.latest_placeholder')}
        size={InputSize.Large}
        value={current}
      />
    </Card>
  );
}

/** Why there is no comparison to show yet, or that it failed to load. */
function ScanMessages({
  analysisCount,
  error,
  isReport,
  project,
}: Readonly<{ analysisCount: number; error: boolean; isReport: boolean; project: string | null }>) {
  return (
    <>
      {error && (
        <FlagMessage className="sw-mb-4" variant="error">
          {translate('analytics.governance.scan.error')}
        </FlagMessage>
      )}
      {project && analysisCount === 1 && (
        <Text isSubdued>{translate('analytics.governance.scan.single_analysis')}</Text>
      )}
      {!project && (
        <Text isSubdued>
          {translate(
            isReport
              ? 'analytics.governance.scan.none_selected'
              : 'analytics.governance.scan.pick_project',
          )}
        </Text>
      )}
    </>
  );
}

function ComparisonView({
  comparison,
  organization,
  request,
}: Readonly<{ comparison: ScanComparison; organization: string; request: ScanComparisonRequest }>) {
  const isReport = useIsReport();
  const integer = (value: number) => formatMeasure(value, MetricType.Integer);
  const { exceptionChanges, newIssues, remediated, severityChanges } = comparison;
  const [list, setList] = React.useState(ScanList.New);
  const findings = React.useRef<HTMLDivElement>(null);
  const counts: Record<ScanList, number> = {
    [ScanList.New]: newIssues.total,
    [ScanList.Remediated]: remediated.total,
    [ScanList.SeverityChanges]: severityChanges.total,
    [ScanList.ExceptionChanges]:
      exceptionChanges.accepted + exceptionChanges.falsePositive + exceptionChanges.reopened,
  };
  const open = (value: ScanList) => () => {
    setList(value);
    if (findings.current) {
      scrollBelowHeader(findings.current);
    }
  };

  return (
    <>
      <Text as="p" className="sw-mb-4">
        {translateWithParameters(
          'analytics.governance.scan.summary',
          comparison.project.name,
          format(parseDate(comparison.base.date), 'PPp'),
          format(parseDate(comparison.analysis.date), 'PPp'),
        )}
      </Text>
      <div className="sw-grid sw-grid-cols-4 sw-gap-4 sw-mb-6">
        <StatTile
          color={STATUS_COLORS.danger}
          footnote={translateWithParameters(
            'analytics.governance.scan.new.footnote',
            integer(newIssues.open),
          )}
          icon={<IconBug />}
          info={translate('analytics.governance.scan.new.info')}
          label={translate('analytics.governance.scan.new')}
          onClick={isReport ? undefined : open(ScanList.New)}
        >
          {integer(counts[ScanList.New])}
        </StatTile>
        <StatTile
          color={STATUS_COLORS.success}
          footnote={
            remediated.complete
              ? undefined
              : translate('analytics.governance.scan.remediated.incomplete')
          }
          icon={<IconCheckCircle />}
          info={translate('analytics.governance.scan.remediated.info')}
          label={translate('analytics.governance.scan.remediated')}
          onClick={isReport ? undefined : open(ScanList.Remediated)}
        >
          {integer(counts[ScanList.Remediated])}
        </StatTile>
        <StatTile
          color={STATUS_COLORS.warning}
          footnote={translateWithParameters(
            'analytics.governance.scan.severity.footnote',
            integer(severityChanges.raised),
            integer(severityChanges.lowered),
          )}
          icon={<IconArrowUpRight />}
          info={translate('analytics.governance.scan.severity.info')}
          label={translate('analytics.governance.scan.severity')}
          onClick={isReport ? undefined : open(ScanList.SeverityChanges)}
        >
          {integer(counts[ScanList.SeverityChanges])}
        </StatTile>
        <StatTile
          color={MAGNITUDE_COLOR}
          footnote={translateWithParameters(
            'analytics.governance.scan.exceptions.footnote',
            integer(exceptionChanges.accepted),
            integer(exceptionChanges.falsePositive),
            integer(exceptionChanges.reopened),
          )}
          icon={<IconWarning />}
          info={translate('analytics.governance.scan.exceptions.info')}
          label={translate('analytics.governance.scan.exceptions')}
          onClick={isReport ? undefined : open(ScanList.ExceptionChanges)}
        >
          {integer(counts[ScanList.ExceptionChanges])}
        </StatTile>
      </div>

      <SeverityChangesCard comparison={comparison} organization={organization} />

      <MeasuresCard comparison={comparison} organization={organization} />

      <div className="sw-mt-6" ref={findings}>
        {isReport ? (
          SCAN_LISTS.map((value) => (
            <FindingsCard
              className="sw-mb-6"
              count={counts[value]}
              key={value}
              list={value}
              note={value === ScanList.Remediated ? remediatedNote(comparison) : undefined}
              organization={organization}
              request={request}
            />
          ))
        ) : (
          <FindingsCard
            count={counts[list]}
            list={list}
            note={list === ScanList.Remediated ? remediatedNote(comparison) : undefined}
            onListChange={setList}
            organization={organization}
            request={request}
            tabs={SCAN_LISTS.map((value) => ({
              label: `${translate('analytics.governance.scan.list', value)} (${integer(counts[value])})`,
              value,
            }))}
          />
        )}
      </div>
    </>
  );
}

function remediatedNote(comparison: ScanComparison) {
  return comparison.remediated.complete
    ? undefined
    : translateWithParameters(
        'analytics.governance.scan.remediated.note',
        comparison.remediated.retentionDays,
      );
}

type ChangeRow = {
  key: string;
  label: string;
  /** How a positive value reads: an increase in the issue count is bad, a decrease good. */
  sign: 'up-is-bad' | 'neutral';
  total: number;
  values: Record<string, number | undefined>;
};

function severityChangeRows(comparison: ScanComparison): ChangeRow[] {
  const { newIssues, remediated, severityChanges } = comparison;
  const bySeverity = (matrix: ScanComparison['newIssues']['byType']) =>
    Object.fromEntries(
      SEVERITIES.map((severity) => [severity, countOf(matrix, undefined, severity)]),
    );
  const added = bySeverity(newIssues.byType);
  const fixed = bySeverity(remediated.byType);
  return [
    {
      key: 'new',
      label: translate('analytics.governance.scan.new'),
      sign: 'up-is-bad',
      total: newIssues.total,
      values: added,
    },
    {
      key: 'remediated',
      label: translate('analytics.governance.scan.remediated'),
      // Stored as a decrease in the issue count, so a negative value reads as good, as on the net row.
      sign: 'up-is-bad',
      total: -remediated.total,
      values: Object.fromEntries(SEVERITIES.map((severity) => [severity, -fixed[severity]])),
    },
    {
      key: 'net',
      label: translate('analytics.governance.scan.net_change'),
      sign: 'up-is-bad',
      total: newIssues.total - remediated.total,
      values: Object.fromEntries(
        SEVERITIES.map((severity) => [severity, added[severity] - fixed[severity]]),
      ),
    },
    {
      key: 'severity',
      label: translate('analytics.governance.scan.severity'),
      sign: 'neutral',
      total: severityChanges.total,
      values: Object.fromEntries(
        SEVERITIES.map((severity) => [
          severity,
          severityChanges.bySeverity ? (severityChanges.bySeverity[severity] ?? 0) : undefined,
        ]),
      ),
    },
  ];
}

function severityChangesTable(comparison: ScanComparison): CsvTable {
  return {
    header: [
      translate('analytics.governance.scan.change_type'),
      translate('total'),
      ...SEVERITIES.map((severity) => translate('severity', severity)),
    ],
    rows: severityChangeRows(comparison).map((row) => [
      row.label,
      row.total,
      ...SEVERITIES.map((severity) => row.values[severity]),
    ]),
  };
}

/** Whether a change reads as bad for its row; undefined for a row that is neither good nor bad. */
function isBadChange(sign: ChangeRow['sign'], value: number) {
  return sign === 'up-is-bad' ? value > 0 : undefined;
}

/** A change as shown: its size alone for a row that is neither good nor bad, with its sign otherwise. */
function signedChange(sign: ChangeRow['sign'], value: number) {
  const size = formatMeasure(Math.abs(value), MetricType.Integer);
  if (sign === 'neutral') {
    return size;
  }
  return `${value > 0 ? '+' : '−'}${size}`;
}

/** The color of a change: red when bad, green when good, none for a row that is neither good nor bad. */
function changeColor(sign: ChangeRow['sign'], value: number) {
  const bad = isBadChange(sign, value);
  if (bad === undefined) {
    return undefined;
  }
  return bad ? 'var(--echoes-color-text-danger)' : 'var(--echoes-color-text-success)';
}

/** A count of the severity table: a dash when unknown, a plain 0, or the change colored by whether it is good. */
function changeCell(sign: ChangeRow['sign'], value: number | undefined, strong = false) {
  if (value === undefined) {
    return <Text isSubdued>-</Text>;
  }
  if (value === 0) {
    return <Text isSubdued>0</Text>;
  }
  return (
    <span
      className={strong ? 'sw-typo-semibold' : undefined}
      style={{ color: changeColor(sign, value) }}
    >
      {signedChange(sign, value)}
    </span>
  );
}

/**
 * The comparison at a glance, by severity: what the analyses in between raised, what they remediated, the net change,
 * and how many issues changed severity, counted by the severity they ended with.
 */
function SeverityChangesCard({
  comparison,
  organization,
}: Readonly<{ comparison: ScanComparison; organization: string }>) {
  const rows = severityChangeRows(comparison);

  return (
    <ChartCard
      action={
        <ExportCsvButton
          fileName={exportFileName(
            `scan-comparison-${comparison.project.key}-by-severity`,
            organization,
          )}
          getTable={() => severityChangesTable(comparison)}
        />
      }
      className="sw-mb-6"
      description={translate('analytics.governance.scan.by_severity.description')}
      title={translate('analytics.governance.scan.by_severity')}
    >
      <Table
        columnCount={SEVERITIES.length + 2}
        header={
          <TableRow>
            <ContentCell>{translate('analytics.governance.scan.change_type')}</ContentCell>
            <NumericalCell>{translate('total')}</NumericalCell>
            {SEVERITIES.map((severity) => (
              <NumericalCell key={severity}>{translate('severity', severity)}</NumericalCell>
            ))}
          </TableRow>
        }
      >
        {rows.map((row) => (
          <TableRow key={row.key}>
            <ContentCell>
              {row.key === 'net' ? <strong>{row.label}</strong> : row.label}
            </ContentCell>
            <NumericalCell>{changeCell(row.sign, row.total, true)}</NumericalCell>
            {SEVERITIES.map((severity) => (
              <NumericalCell key={severity}>
                {changeCell(row.sign, row.values[severity])}
              </NumericalCell>
            ))}
          </TableRow>
        ))}
      </Table>
    </ChartCard>
  );
}

function MeasuresCard({
  comparison,
  organization,
}: Readonly<{ comparison: ScanComparison; organization: string }>) {
  const isReport = useIsReport();
  const [showAll, setShowAll] = React.useState(false);
  // The quality gate always shows; the counts only when they moved, unless asked for.
  const changed = comparison.measures.filter(
    ({ change, metric }) => metric === 'alert_status' || (change !== undefined && change !== 0),
  );
  const unchanged = comparison.measures.length - changed.length;
  const measures = showAll || isReport ? comparison.measures : changed;

  return (
    <ChartCard
      action={
        <ExportCsvButton
          fileName={exportFileName(
            `scan-comparison-${comparison.project.key}-net-changes`,
            organization,
          )}
          getTable={() => measuresTable(comparison)}
        />
      }
      description={translate('analytics.governance.scan.net.description')}
      title={translate('analytics.governance.scan.net')}
    >
      <MeasuresTable comparison={{ ...comparison, measures }} />
      {!isReport && unchanged > 0 && (
        <Button
          className="sw-mt-3"
          onClick={() => setShowAll(!showAll)}
          variety={ButtonVariety.PrimaryGhost}
        >
          {showAll
            ? translate('analytics.governance.scan.hide_unchanged')
            : translateWithParameters('analytics.governance.scan.show_unchanged', unchanged)}
        </Button>
      )}
    </ChartCard>
  );
}

function measuresTable(comparison: ScanComparison): CsvTable {
  return {
    header: ['Metric', 'Base analysis', 'Compared analysis', 'Change'],
    rows: comparison.measures.map((m) => [
      translate('metric', m.metric, 'name'),
      m.base,
      m.analysis,
      m.change,
    ]),
  };
}

function MeasuresTable({ comparison }: Readonly<{ comparison: ScanComparison }>) {
  const integer = (value: number) => formatMeasure(value, MetricType.Integer);
  return (
    <Table
      className="sw-table-fixed"
      columnCount={4}
      columnWidths={['40%', '20%', '20%', '20%']}
      header={
        <TableRow>
          <ContentCell>{translate('analytics.governance.scan.metric')}</ContentCell>
          <NumericalCell>
            {translateWithParameters(
              'analytics.governance.scan.from',
              columnLabel(comparison.base),
            )}
          </NumericalCell>
          <NumericalCell>
            {translateWithParameters(
              'analytics.governance.scan.to',
              columnLabel(comparison.analysis),
            )}
          </NumericalCell>
          <NumericalCell>{translate('analytics.governance.scan.change')}</NumericalCell>
        </TableRow>
      }
    >
      {comparison.measures.map(({ analysis, base, change, metric }) => {
        let changeColor: string | undefined;
        if (change !== undefined && change !== 0 && LOWER_IS_BETTER.has(metric)) {
          changeColor = change < 0 ? STATUS_COLORS.success : STATUS_COLORS.danger;
        }
        return (
          <TableRow key={metric}>
            <ContentCell>{translate('metric', metric, 'name')}</ContentCell>
            <NumericalCell>
              {typeof base === 'number' ? integer(base) : (base ?? '-')}
            </NumericalCell>
            <NumericalCell>
              {typeof analysis === 'number' ? integer(analysis) : (analysis ?? '-')}
            </NumericalCell>
            <NumericalCell>
              {change === undefined ? (
                ''
              ) : (
                <span
                  className="sw-inline-flex sw-items-center sw-gap-1"
                  style={{ color: changeColor }}
                >
                  {change > 0 && <IconArrowUpRight />}
                  {change < 0 && <IconArrowDownRight />}
                  {change > 0 ? `+${integer(change)}` : integer(change)}
                </span>
              )}
            </NumericalCell>
          </TableRow>
        );
      })}
    </Table>
  );
}

function IssueLink({
  issue,
}: Readonly<{
  issue: Pick<AnalyticsIssue, 'filePath' | 'issueKey' | 'line'> & { projectKey?: string };
}>) {
  const where = `${issue.filePath ?? issue.issueKey}${issue.line ? `:${issue.line}` : ''}`;
  return issue.projectKey ? (
    <LinkStandalone
      className="sw-truncate"
      title={where}
      to={getComponentIssuesUrl(issue.projectKey, { issues: issue.issueKey, open: issue.issueKey })}
    >
      {where}
    </LinkStandalone>
  ) : (
    <span className="sw-truncate" title={where}>
      {where}
    </span>
  );
}

function RuleCell({ name, rule }: Readonly<{ name?: string; rule: string }>) {
  return (
    <span className="sw-flex sw-flex-col sw-min-w-0">
      <Text>{name ?? rule}</Text>
      {name && (
        <Text className="sw-truncate" isSubdued size={TextSize.Small} title={rule}>
          {rule}
        </Text>
      )}
    </span>
  );
}

const isIssueList = (list: ScanList): list is ScanList.New | ScanList.Remediated =>
  list === ScanList.New || list === ScanList.Remediated;

type Page =
  | { changes: ScanChange[]; issues?: undefined; paging: AnalyticsPaging }
  | { changes?: undefined; issues: AnalyticsIssue[]; paging: AnalyticsPaging };

function loadPage(
  request: ScanComparisonRequest,
  list: ScanList,
  p: number,
  ps: number,
): Promise<Page> {
  return isIssueList(list)
    ? getScanComparisonIssues({ ...request, list, p, ps })
    : getScanComparisonChanges({ ...request, list, p, ps });
}

/** One page of a list of the comparison, reloaded whenever the list, the comparison or the page changes. */
function useFindingsPage(
  request: ScanComparisonRequest,
  list: ScanList,
  page: number,
  pageSize: number,
) {
  const [data, setData] = React.useState<Page>();
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    loadPage(request, list, page, pageSize).then(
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the request is rebuilt on every render
  }, [
    list,
    page,
    pageSize,
    request.organization,
    request.project,
    request.baseAnalysis,
    request.analysis,
  ]);

  return { data, error, loading };
}

/** Every row of a list of the comparison, for the CSV export. */
async function exportFindings(request: ScanComparisonRequest, list: ScanList): Promise<CsvTable> {
  if (isIssueList(list)) {
    const { items, truncated } = await fetchAllPages((p, ps) =>
      getScanComparisonIssues({ ...request, list, p, ps }).then((r) => ({
        items: r.issues,
        paging: r.paging,
      })),
    );
    return { ...scanIssuesTable(items), truncated };
  }
  const { items, truncated } = await fetchAllPages((p, ps) =>
    getScanComparisonChanges({ ...request, list, p, ps }).then((r) => ({
      items: r.changes,
      paging: r.paging,
    })),
  );
  return { ...scanChangesTable(items), truncated };
}

/**
 * One list of the comparison, a page at a time. The PDF shows the first rows of it; the CSV export has every row.
 */
function FindingsCard({
  className,
  count,
  list,
  note,
  onListChange,
  organization,
  request,
  tabs,
}: Readonly<{
  className?: string;
  count: number;
  list: ScanList;
  note?: string;
  onListChange?: (list: ScanList) => void;
  organization: string;
  request: ScanComparisonRequest;
  tabs?: Array<{ label: string; value: ScanList }>;
}>) {
  const isReport = useIsReport();
  // The page is kept with the list and comparison it was picked for: another one starts on page 1 straight away, with no
  // load of the old page first.
  const listKey = [list, request.project, request.baseAnalysis, request.analysis].join('|');
  const [paging, setPaging] = React.useState({
    key: listKey,
    page: 1,
    pageSize: isReport ? REPORT_ROWS : (PAGE_SIZES[0] as number),
  });
  const page = paging.key === listKey ? paging.page : 1;
  const { pageSize } = paging;
  const { data, error, loading } = useFindingsPage(request, list, page, pageSize);

  return (
    <ChartCard
      action={
        <ExportCsvButton
          fileName={exportFileName(`scan-comparison-${request.project}-${list}`, organization)}
          getTable={() => exportFindings(request, list)}
        />
      }
      className={className}
      description={note}
      loading={loading && data !== undefined}
      title={translate(
        tabs ? 'analytics.governance.scan.lists' : `analytics.governance.scan.list.${list}`,
      )}
    >
      {tabs && onListChange && (
        <CompactToggle>
          <ToggleButton
            label={translate('analytics.governance.scan.lists')}
            onChange={onListChange}
            options={tabs}
            value={list}
          />
        </CompactToggle>
      )}
      <div className={tabs ? 'sw-mt-4' : undefined}>
        {error && (
          <FlagMessage className="sw-mb-4" variant="error">
            {translate('analytics.governance.scan.error')}
          </FlagMessage>
        )}
        {data === undefined ? (
          <Spinner loading={loading} />
        ) : (
          <FindingsPage
            count={count}
            data={data}
            isReport={isReport}
            onPageChange={(p, ps) => setPaging({ key: listKey, page: p, pageSize: ps })}
            page={page}
            pageSize={pageSize}
            projectKey={request.project}
          />
        )}
      </div>
    </ChartCard>
  );
}

/** The loaded page of a list: its rows, with the pagination, or in the PDF a note of how many rows it leaves out. */
function FindingsPage({
  count,
  data,
  isReport,
  onPageChange,
  page,
  pageSize,
  projectKey,
}: Readonly<{
  count: number;
  data: Page;
  isReport: boolean;
  onPageChange: (page: number, pageSize: number) => void;
  page: number;
  pageSize: number;
  projectKey: string;
}>) {
  const { total } = data.paging;
  return (
    <>
      {count === 0 && total === 0 && (
        <Text isSubdued>{translate('analytics.governance.scan.none')}</Text>
      )}
      {data.issues && data.issues.length > 0 && <IssueTable issues={data.issues} />}
      {data.changes && data.changes.length > 0 && (
        <ChangeTable changes={data.changes} projectKey={projectKey} />
      )}
      {total > 0 && !isReport && (
        <Pagination
          onChange={onPageChange}
          page={page}
          pageSize={pageSize}
          serverPaged
          total={total}
        />
      )}
      {isReport && total > REPORT_ROWS && (
        <Text as="p" className="sw-mt-2" isSubdued size={TextSize.Small}>
          {translateWithParameters(
            'analytics.governance.scan.report_rows',
            REPORT_ROWS,
            formatMeasure(total, MetricType.Integer),
          )}
        </Text>
      )}
    </>
  );
}

function IssueTable({ issues }: Readonly<{ issues: AnalyticsIssue[] }>) {
  return (
    <Table
      className="sw-table-fixed"
      columnCount={ISSUE_COLUMNS.length}
      columnWidths={ISSUE_COLUMNS}
      header={
        <TableRow>
          <ContentCell>{translate('analytics.governance.issue')}</ContentCell>
          <ContentCell>{translate('analytics.quality.rule')}</ContentCell>
          <ContentCell>{translate('analytics.governance.type')}</ContentCell>
          <ContentCell>{translate('analytics.quality.severity')}</ContentCell>
          <ContentCell>{translate('status')}</ContentCell>
        </TableRow>
      }
    >
      {issues.map((issue) => (
        <TableRow key={issue.issueKey}>
          <ContentCell>
            <IssueLink issue={issue} />
          </ContentCell>
          <ContentCell>
            <RuleCell name={issue.ruleName} rule={issue.rule} />
          </ContentCell>
          <ContentCell>{issue.type ? translate('issue.type', issue.type) : '-'}</ContentCell>
          <ContentCell>{issue.severity ? translate('severity', issue.severity) : '-'}</ContentCell>
          <ContentCell>
            {issue.resolution
              ? translate('issue.resolution', issue.resolution)
              : translate('issue.status', issue.status ?? 'OPEN')}
          </ContentCell>
        </TableRow>
      ))}
    </Table>
  );
}

function ChangeTable({
  changes,
  projectKey,
}: Readonly<{ changes: ScanChange[]; projectKey: string }>) {
  const label = (value?: string) => {
    if (!value) {
      return translate('issue.status.OPEN');
    }
    if (value === 'ACCEPTED' || value === 'FALSE_POSITIVE') {
      return translate('issue.issue_status', value);
    }
    return (SEVERITIES as readonly string[]).includes(value)
      ? translate('severity', value)
      : translate('issue.resolution', value);
  };
  return (
    <Table
      className="sw-table-fixed"
      columnCount={CHANGE_COLUMNS.length}
      columnWidths={CHANGE_COLUMNS}
      header={
        <TableRow>
          <ContentCell>{translate('analytics.governance.issue')}</ContentCell>
          <ContentCell>{translate('analytics.quality.rule')}</ContentCell>
          <ContentCell>{translate('analytics.governance.scan.change')}</ContentCell>
          <ContentCell>{translate('analytics.governance.audit.user')}</ContentCell>
          <ContentCell>{translate('analytics.governance.audit.date')}</ContentCell>
        </TableRow>
      }
    >
      {changes.map((change) => (
        <TableRow key={`${change.issueKey}-${change.date}`}>
          <ContentCell>
            <IssueLink issue={{ ...change, projectKey }} />
          </ContentCell>
          <ContentCell>
            <RuleCell name={change.ruleName} rule={change.rule} />
          </ContentCell>
          <ContentCell>
            {label(change.from)} → {label(change.to)}
          </ContentCell>
          <ContentCell>{change.user ? userLabel(change.user) : '-'}</ContentCell>
          <ContentCell className="sw-whitespace-nowrap">
            <DateFormatter date={change.date} long={false} />
          </ContentCell>
        </TableRow>
      ))}
    </Table>
  );
}

const Arrow = styled.span`
  display: inline-flex;
  align-items: center;
  height: 40px;
  color: var(--echoes-color-icon-subdued);
`;
