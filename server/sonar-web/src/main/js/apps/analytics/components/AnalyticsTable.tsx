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
  ButtonIcon,
  ButtonVariety,
  IconOverview,
  IconTriangleDown,
  IconTriangleUp,
  LinkStandalone,
  Text,
} from '@sonarsource/echoes-react';
import { orderBy } from 'lodash';
import * as React from 'react';
import { ContentCell, InputSearch, Table, TableRow } from '~design-system';
import { formatMeasure } from '~sonar-aligned/helpers/measures';
import { getComponentIssuesUrl } from '~sonar-aligned/helpers/urls';
import { MetricType } from '~sonar-aligned/types/metrics';
import DateTimeFormatter from '../../../components/intl/DateTimeFormatter';
import { translate, translateWithParameters } from '../../../helpers/l10n';
import { getProjectUrl } from '../../../helpers/urls';
import { TaskStatuses } from '../../../types/tasks';
import { CsvTable, exportFileName } from '../csv';
import { useIsReport } from '../report';
import {
  AnalysisStatus,
  AnalyticsFilterState,
  AnalyticsProject,
  ISSUE_TYPES,
  IssueMatrix,
  countIssues,
} from '../utils';
import ChartCard from './charts/ChartCard';
import { STATUS_COLORS } from './charts/colors';
import { TaskStatusIcon } from './charts/taskStatus';
import ExportCsvButton from './ExportCsvButton';
import Pagination, { PAGE_SIZES } from './Pagination';

interface Props {
  filters: AnalyticsFilterState;
  loading: boolean;
  matrices: Record<string, IssueMatrix>;
  onOpenScorecard: (project: AnalyticsProject) => void;
  organization: string;
  projects: AnalyticsProject[];
  taskStatuses: Record<string, TaskStatuses>;
}

type SortKey = 'name' | 'status' | 'issues' | 'analysisDate';

/** Quality gate colours: the ones the quality gate donut above the table uses. */
const STATUS_COLOR = {
  [AnalysisStatus.Passed]: STATUS_COLORS.success,
  [AnalysisStatus.Failed]: STATUS_COLORS.danger,
  [AnalysisStatus.NotAvailable]: STATUS_COLORS.neutral,
};

const STATUS_ORDER = {
  [AnalysisStatus.Failed]: 0,
  [AnalysisStatus.Passed]: 1,
  [AnalysisStatus.NotAvailable]: 2,
};

// Project | Scorecard | Analysis Status | Bugs | Code Smells | Vulnerabilities | Background Tasks | Last Analysis |
// Total Issues
const COLUMN_WIDTHS = ['20%', '8%', '10%', '7%', '10%', '11%', '11%', '14%', '9%'];
const NO_VALUE = '-';
// The report lists the projects with the most open issues, not every project of a large organization.
const REPORT_ROWS = 100;

type Sort = { asc: boolean; key: SortKey };
type Paging = { page: number; pageSize: number };

/** Whether a project's name or key holds the search, in lower case; every project does when there is none. */
function matchesSearch({ key, name }: AnalyticsProject, search: string) {
  return search === '' || name.toLowerCase().includes(search) || key.toLowerCase().includes(search);
}

/** What the rows are sorted by for a column. */
function sortValueOf(
  key: SortKey,
  matrices: Record<string, IssueMatrix>,
  filters: AnalyticsFilterState,
) {
  return {
    name: (p: AnalyticsProject) => p.name.toLowerCase(),
    status: (p: AnalyticsProject) => STATUS_ORDER[p.status],
    issues: (p: AnalyticsProject) => countIssues(matrices[p.key], filters),
    analysisDate: (p: AnalyticsProject) => p.analysisDate ?? '',
  }[key];
}

/** The projects matching the search, sorted by the column picked, then by name. */
function sortedRows(
  projects: AnalyticsProject[],
  query: string,
  sort: Sort,
  matrices: Record<string, IssueMatrix>,
  filters: AnalyticsFilterState,
) {
  const search = query.trim().toLowerCase();
  const matching = projects.filter((project) => matchesSearch(project, search));
  const sortValue = sortValueOf(sort.key, matrices, filters);
  return orderBy(matching, [sortValue, 'name'], [sort.asc ? 'asc' : 'desc', 'asc']);
}

/** The rows shown: the page picked on screen, or the first rows in a report. */
function rowsShown(rows: AnalyticsProject[], isReport: boolean, paging: Paging) {
  return isReport
    ? rows.slice(0, REPORT_ROWS)
    : rows.slice((paging.page - 1) * paging.pageSize, paging.page * paging.pageSize);
}

/** Clicking the sorted column reverses it; another column sorts ascending by name, else descending. */
function nextSort(current: Sort, key: SortKey): Sort {
  return { key, asc: current.key === key ? !current.asc : key === 'name' };
}

/** How many projects there are, or in a report that only the top ones are listed. */
function countLabel(isReport: boolean, total: number) {
  return isReport && total > REPORT_ROWS
    ? translateWithParameters(
        'analytics.report.top_projects',
        REPORT_ROWS,
        formatMeasure(total, MetricType.Integer),
      )
    : translateWithParameters('analytics.table.count', formatMeasure(total, MetricType.Integer));
}

export default function AnalyticsTable(props: Readonly<Props>) {
  const isReport = useIsReport();
  const { filters, loading, matrices, onOpenScorecard, organization, projects, taskStatuses } =
    props;
  const [query, setQuery] = React.useState('');
  const [sort, setSort] = React.useState<Sort>({
    key: 'issues',
    asc: false,
  });
  const [paging, setPaging] = React.useState<Paging>({
    page: 1,
    pageSize: PAGE_SIZES[0] as number,
  });

  const rows = React.useMemo(
    () => sortedRows(projects, query, sort, matrices, filters),
    [projects, query, sort, matrices, filters],
  );

  // Back to the first page whenever the rows change, so the page shown always exists.
  React.useEffect(() => {
    setPaging((current) => ({ ...current, page: 1 }));
  }, [projects, query, sort, filters]);

  const pageRows = rowsShown(rows, isReport, paging);

  const changeSort = (key: SortKey) => setSort((current) => nextSort(current, key));

  const header = (key: SortKey, label: string) => (
    <SortHeader label={label} onSort={changeSort} sort={sort} sortKey={key} />
  );

  return (
    <ChartCard
      action={
        <div className="sw-flex sw-items-center sw-gap-4">
          <Text isSubdued>{countLabel(isReport, rows.length)}</Text>
          {!isReport && (
            <InputSearch
              onChange={setQuery}
              placeholder={translate('analytics.table.search')}
              size="medium"
              value={query}
            />
          )}
          <ExportCsvButton
            fileName={exportFileName('projects', organization)}
            getTable={() => projectsTable(rows, matrices, filters, taskStatuses)}
          />
        </div>
      }
      loading={loading}
      title={translate('analytics.table.title')}
    >
      {rows.length === 0 ? (
        <Text as="p" className="sw-my-4" isSubdued>
          {translate('no_results')}
        </Text>
      ) : (
        <div>
          <Table
            className="sw-table-fixed"
            columnCount={COLUMN_WIDTHS.length}
            columnWidths={COLUMN_WIDTHS}
            header={
              <TableRow>
                <ContentCell>{header('name', translate('analytics.table.project'))}</ContentCell>
                <ContentCell className="sw-justify-center sw-text-center">
                  {translate('analytics.scorecard.button')}
                </ContentCell>
                <ContentCell className="sw-justify-center sw-text-center sw-whitespace-nowrap">
                  {header('status', translate('analytics.table.analysis_status'))}
                </ContentCell>
                {ISSUE_TYPES.map((type) => (
                  <ContentCell
                    className="sw-justify-center sw-text-center sw-whitespace-nowrap"
                    key={type}
                  >
                    {translate('issue.type', type, 'plural')}
                  </ContentCell>
                ))}
                <ContentCell className="sw-justify-center sw-text-center sw-whitespace-nowrap">
                  {translate('background_tasks.page')}
                </ContentCell>
                <ContentCell className="sw-justify-center sw-text-center sw-whitespace-nowrap">
                  {header('analysisDate', translate('analytics.table.last_analysis'))}
                </ContentCell>
                <ContentCell className="sw-justify-center sw-text-center sw-whitespace-nowrap">
                  {header('issues', translate('analytics.table.total_issues'))}
                </ContentCell>
              </TableRow>
            }
          >
            {pageRows.map((project) => (
              <ProjectRow
                filters={filters}
                isReport={isReport}
                key={project.key}
                matrix={matrices[project.key]}
                onOpenScorecard={onOpenScorecard}
                project={project}
                taskStatus={taskStatuses[project.key]}
              />
            ))}
          </Table>
        </div>
      )}

      <Pagination
        onChange={(page, pageSize) => setPaging({ page, pageSize })}
        page={paging.page}
        pageSize={paging.pageSize}
        total={rows.length}
      />
    </ChartCard>
  );
}

/** A column header that sorts by its column, with an arrow on the sorted one. */
function SortHeader({
  label,
  onSort,
  sort,
  sortKey,
}: Readonly<{ label: string; onSort: (key: SortKey) => void; sort: Sort; sortKey: SortKey }>) {
  return (
    <SortButton onClick={() => onSort(sortKey)} type="button">
      {label}
      {sort.key === sortKey && (sort.asc ? <IconTriangleUp /> : <IconTriangleDown />)}
    </SortButton>
  );
}

/** One project: its links, quality gate, issues by type, latest background task, last analysis and issue total. */
function ProjectRow({
  filters,
  isReport,
  matrix,
  onOpenScorecard,
  project,
  taskStatus,
}: Readonly<{
  filters: AnalyticsFilterState;
  isReport: boolean;
  matrix?: IssueMatrix;
  onOpenScorecard: (project: AnalyticsProject) => void;
  project: AnalyticsProject;
  taskStatus?: TaskStatuses;
}>) {
  return (
    <TableRow>
      <ContentCell>
        <span className="sw-flex sw-min-w-0">
          <LinkStandalone
            className="sw-truncate"
            title={project.name}
            to={getProjectUrl(project.key)}
          >
            {project.name}
          </LinkStandalone>
        </span>
      </ContentCell>
      <ContentCell className="sw-justify-center sw-text-center">
        {isReport ? (
          NO_VALUE
        ) : (
          <ButtonIcon
            Icon={IconOverview}
            ariaLabel={translateWithParameters('analytics.scorecard.title', project.name)}
            onClick={() => onOpenScorecard(project)}
            tooltipContent={translateWithParameters('analytics.scorecard.title', project.name)}
            variety={ButtonVariety.DefaultGhost}
          />
        )}
      </ContentCell>
      <ContentCell className="sw-justify-center sw-text-center sw-whitespace-nowrap sw-gap-2">
        <StatusDot aria-hidden style={{ backgroundColor: STATUS_COLOR[project.status] }} />
        {translate('analytics.status', project.status)}
      </ContentCell>
      {ISSUE_TYPES.map((type) => (
        <ContentCell className="sw-justify-center sw-text-center" key={type}>
          <IssueCount filters={filters} matrix={matrix} projectKey={project.key} type={type} />
        </ContentCell>
      ))}
      <ContentCell className="sw-justify-center sw-text-center sw-whitespace-nowrap sw-gap-1">
        {taskStatus ? (
          <>
            <TaskStatusIcon status={taskStatus} />
            {translate('background_task.status', taskStatus)}
          </>
        ) : (
          NO_VALUE
        )}
      </ContentCell>
      <ContentCell className="sw-justify-center sw-text-center sw-whitespace-nowrap">
        {project.analysisDate ? <DateTimeFormatter date={project.analysisDate} short /> : NO_VALUE}
      </ContentCell>
      <ContentCell className="sw-justify-center sw-text-center sw-typo-semibold">
        {formatMeasure(countIssues(matrix, filters), MetricType.Integer)}
      </ContentCell>
    </TableRow>
  );
}

/**
 * A project's open issues of one type, linking to them; a dash when the type filter leaves it out, and a plain 0 when
 * there are none.
 */
function IssueCount({
  filters,
  matrix,
  projectKey,
  type,
}: Readonly<{
  filters: AnalyticsFilterState;
  matrix?: IssueMatrix;
  projectKey: string;
  type: (typeof ISSUE_TYPES)[number];
}>) {
  if (filters.type && filters.type !== type) {
    return <Text isSubdued>{NO_VALUE}</Text>;
  }
  const count = countIssues(matrix, { type, severity: filters.severity });
  if (count === 0) {
    return <Text isSubdued>0</Text>;
  }
  return (
    <LinkStandalone
      to={getComponentIssuesUrl(projectKey, {
        resolved: 'false',
        types: type,
        severities: filters.severity,
      })}
    >
      {formatMeasure(count, MetricType.Integer)}
    </LinkStandalone>
  );
}

const SortButton = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;

  &:hover {
    text-decoration: underline;
  }
`;

/** Every project of the table, as filtered, searched and sorted on screen. */
function projectsTable(
  rows: AnalyticsProject[],
  matrices: Record<string, IssueMatrix>,
  filters: AnalyticsFilterState,
  taskStatuses: Record<string, TaskStatuses>,
): CsvTable {
  return {
    header: [
      'Project key',
      'Project',
      'Tags',
      'Quality gate',
      'Last analysis',
      'Latest background task',
      ...ISSUE_TYPES.map((type) => translate('issue.type', type, 'plural')),
      'Total issues',
    ],
    rows: rows.map((project) => [
      project.key,
      project.name,
      project.tags.join(' '),
      translate('analytics.status', project.status),
      project.analysisDate,
      taskStatuses[project.key],
      ...ISSUE_TYPES.map((type) =>
        countIssues(matrices[project.key], { type, severity: filters.severity }),
      ),
      countIssues(matrices[project.key], filters),
    ]),
  };
}

/** A project's quality gate, as a dot in its status colour. */
const StatusDot = styled.span`
  flex-shrink: 0;
  width: 10px;
  height: 10px;
  border-radius: 50%;
`;
