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
import { Button, Text } from '@sonarsource/echoes-react';
import * as React from 'react';
import { ContentCell, Link, NumericalCell, Table, TableRow, themeColor } from '~design-system';
import { formatMeasure } from '~sonar-aligned/helpers/measures';
import { queryToSearchString } from '~sonar-aligned/helpers/urls';
import { MetricType } from '~sonar-aligned/types/metrics';
import {
  PullRequestAnalytics,
  PullRequestProjectStats,
  getPullRequestAnalytics,
} from '../../../api/codescan-analytics';
import DateTimeFormatter from '../../../components/intl/DateTimeFormatter';
import { hasMessage, translate, translateWithParameters } from '../../../helpers/l10n';
import { useProjectScope } from '../projectScope';
import { useIsReport } from '../report';
import ChartCard from './charts/ChartCard';
import { MAGNITUDE_COLOR } from './charts/colors';
import InlineBar from './charts/InlineBar';

interface Props {
  days: number;
  organization: string;
}

const PAGE_SIZE = 20;
const SALESFORCE = 'metadata_api';

export function projectTypeLabel(type: string) {
  return hasMessage('analytics.pr.type', type) ? translate('analytics.pr.type', type) : type;
}

/** The project's pull request list, where each pull request links to its analysis. */
function pullRequestsUrl(projectKey: string) {
  return { pathname: '/project/branches', search: queryToSearchString({ id: projectKey }) };
}

/**
 * How many pull requests each kind of project gets analyzed: Salesforce orgs, repositories CodeScan pulls from
 * GitHub, GitLab or Bitbucket, and projects scanned from the customer's own CI. Built on CodeScan's own data,
 * so it stays hidden when CodeScan's services do not answer.
 */
/** Pages read when looking for one project's pull requests: the service lists every project and has no project filter. */
const SCOPE_PAGE_SIZE = 500;

/**
 * One project's pull request figures, as the service would answer for an organization of that project alone. The
 * service only answers for the whole organization, so its project list is read until the project is found; the
 * figures by integration type are then that project's own.
 */
async function fetchProjectPullRequests(
  organization: string,
  project: string,
  days: number,
  type: string | undefined,
): Promise<PullRequestAnalytics> {
  let page = 1;
  let first: PullRequestAnalytics | undefined;
  let row: PullRequestProjectStats | undefined;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop -- pages are read one after the other, until the project is found
    const result = await getPullRequestAnalytics({
      organizationKey: organization,
      days,
      page,
      pageSize: SCOPE_PAGE_SIZE,
    });
    first = first ?? result;
    row = result.projects.find(({ projectKey }) => projectKey === project);
    if (
      row !== undefined ||
      page * SCOPE_PAGE_SIZE >= result.total ||
      result.projects.length === 0
    ) {
      break;
    }
    page += 1;
  }
  const byType = row
    ? [
        {
          analyses: row.analyses,
          failedAnalyses: row.failedAnalyses,
          failedJobs: row.failedJobs,
          projects: 1,
          projectsWithPullRequests: row.pullRequestsReceived + row.pullRequestsAnalyzed > 0 ? 1 : 0,
          pullRequestsAnalyzed: row.pullRequestsAnalyzed,
          pullRequestsReceived: row.pullRequestsReceived,
          type: row.type,
        },
      ]
    : [];
  const projects = row && (type === undefined || row.type === type) ? [row] : [];
  return { byType, days: first.days, projects, total: projects.length };
}

export default function PullRequestsPanel({ days, organization }: Readonly<Props>) {
  const project = useProjectScope();
  const isReport = useIsReport();
  const [type, setType] = React.useState<string>();
  const [data, setData] = React.useState<PullRequestAnalytics>();
  const [rows, setRows] = React.useState<PullRequestProjectStats[]>([]);
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(true);
  const [unavailable, setUnavailable] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    (project === undefined
      ? getPullRequestAnalytics({
          organizationKey: organization,
          days,
          type,
          page: 1,
          pageSize: PAGE_SIZE,
        })
      : fetchProjectPullRequests(organization, project, days, type)
    ).then(
      (result) => {
        if (active) {
          setData(result);
          setRows(result.projects);
          setPage(1);
          setLoading(false);
        }
      },
      () => {
        if (active) {
          setUnavailable(true);
          setLoading(false);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [organization, days, type, project]);

  const loadMore = () => {
    setLoading(true);
    getPullRequestAnalytics({
      organizationKey: organization,
      days,
      type,
      page: page + 1,
      pageSize: PAGE_SIZE,
    }).then(
      (result) => {
        setRows((current) => [...current, ...result.projects]);
        setPage(page + 1);
        setLoading(false);
      },
      () => setLoading(false),
    );
  };

  if (unavailable) {
    return null;
  }
  if (data === undefined) {
    // Nothing to draw until CodeScan answers, but a PDF being made must still wait for it.
    return loading ? <div aria-busy="true" hidden /> : null;
  }

  return (
    <div className="sw-flex sw-flex-col sw-gap-6 sw-mb-8">
      <ByTypeCard data={data} loading={loading} onTypeChange={setType} type={type} />
      <ByProjectCard
        loading={loading}
        // scoped to a project, its one row is all there is
        onLoadMore={isReport || project !== undefined ? undefined : loadMore}
        rows={rows}
        total={data.total}
        type={type}
      />
    </div>
  );
}

const integer = (value: number) => formatMeasure(value, MetricType.Integer);

/** Pull requests received, which projects scanned from the customer's own CI do not report. */
function receivedLabel(stats: { pullRequestsReceived: number; type: string }) {
  return stats.type.startsWith('ci') ? '-' : integer(stats.pullRequestsReceived);
}

/** Pull requests by kind of project, each kind filtering the projects below. */
function ByTypeCard({
  data,
  loading,
  onTypeChange,
  type,
}: Readonly<{
  data: PullRequestAnalytics;
  loading: boolean;
  onTypeChange: (type: string | undefined) => void;
  type?: string;
}>) {
  const maxByType = Math.max(...data.byType.map((t) => t.pullRequestsAnalyzed), 1);
  return (
    <ChartCard
      description={translate('analytics.pr.by_type.description')}
      loading={loading}
      title={translate('analytics.pr.by_type')}
    >
      <Table
        className="sw-table-fixed"
        columnCount={TYPE_COLUMNS.length}
        columnWidths={TYPE_COLUMNS}
        header={
          <TableRow>
            <ContentCell>{translate('analytics.pr.project_type')}</ContentCell>
            <NumericalCell>{translate('analytics.pr.projects_with_prs')}</NumericalCell>
            <NumericalCell>{translate('analytics.pr.received')}</NumericalCell>
            <NumericalCell>{translate('analytics.pr.analyzed')}</NumericalCell>
            <NumericalCell>{translate('analytics.pr.analyses')}</NumericalCell>
            <NumericalCell>{translate('analytics.pr.failed')}</NumericalCell>
          </TableRow>
        }
      >
        {data.byType.map((stats) => {
          const selected = type === stats.type;
          return (
            <TableRow key={stats.type}>
              <ContentCell>
                <TypeButton
                  aria-pressed={selected}
                  className={selected ? 'selected' : undefined}
                  onClick={() => onTypeChange(selected ? undefined : stats.type)}
                  type="button"
                >
                  {projectTypeLabel(stats.type)}
                </TypeButton>
              </ContentCell>
              <NumericalCell>
                {translateWithParameters(
                  'analytics.pr.x_of_y',
                  integer(stats.projectsWithPullRequests),
                  integer(stats.projects),
                )}
              </NumericalCell>
              <NumericalCell>{receivedLabel(stats)}</NumericalCell>
              <NumericalCell>
                <InlineBar
                  color={MAGNITUDE_COLOR}
                  max={maxByType}
                  value={stats.pullRequestsAnalyzed}
                />
              </NumericalCell>
              <NumericalCell>{integer(stats.analyses)}</NumericalCell>
              <NumericalCell>{integer(stats.failedAnalyses + stats.failedJobs)}</NumericalCell>
            </TableRow>
          );
        })}
      </Table>
      {data.byType.some((stats) => stats.type === SALESFORCE) && (
        <Text as="p" className="sw-mt-3" isSubdued>
          {translate('analytics.pr.salesforce_note')}
        </Text>
      )}
    </ChartCard>
  );
}

/** Pull requests by project, of the kind picked above if any, loaded a page at a time. */
function ByProjectCard({
  loading,
  onLoadMore,
  rows,
  total,
  type,
}: Readonly<{
  loading: boolean;
  /** Loads the next page; none in the PDF, which shows the first page only. */
  onLoadMore?: () => void;
  rows: PullRequestProjectStats[];
  total: number;
  type?: string;
}>) {
  const maxByProject = Math.max(...rows.map((p) => p.pullRequestsAnalyzed), 1);
  return (
    <ChartCard
      description={
        type
          ? translateWithParameters('analytics.pr.by_project.filtered', projectTypeLabel(type))
          : translate('analytics.pr.by_project.description')
      }
      loading={loading}
      title={translate('analytics.pr.by_project')}
    >
      {rows.length === 0 ? (
        <Text isSubdued>{translate('analytics.pr.none')}</Text>
      ) : (
        <>
          <Table
            className="sw-table-fixed"
            columnCount={PROJECT_COLUMNS.length}
            columnWidths={PROJECT_COLUMNS}
            header={
              <TableRow>
                <ContentCell>{translate('analytics.table.project')}</ContentCell>
                <ContentCell>{translate('analytics.pr.project_type')}</ContentCell>
                <NumericalCell>{translate('analytics.pr.received')}</NumericalCell>
                <NumericalCell>{translate('analytics.pr.analyzed')}</NumericalCell>
                <NumericalCell>{translate('analytics.pr.analyses')}</NumericalCell>
                <NumericalCell>{translate('analytics.pr.failed')}</NumericalCell>
                <NumericalCell>{translate('analytics.pr.last_analysis')}</NumericalCell>
              </TableRow>
            }
          >
            {rows.map((project) => (
              <ProjectRow key={project.projectKey} max={maxByProject} project={project} />
            ))}
          </Table>
          <div className="sw-flex sw-items-center sw-justify-center sw-gap-4 sw-mt-4">
            <Text isSubdued>{translateWithParameters('x_of_y_shown', rows.length, total)}</Text>
            {onLoadMore && rows.length < total && (
              <Button isDisabled={loading} onClick={onLoadMore}>
                {translate('analytics.table.show_more')}
              </Button>
            )}
          </div>
        </>
      )}
    </ChartCard>
  );
}

/** A project's pull requests, its name opening its pull request list. */
function ProjectRow({ max, project }: Readonly<{ max: number; project: PullRequestProjectStats }>) {
  return (
    <TableRow>
      <ContentCell>
        <Link
          className="sw-truncate"
          title={project.projectName ?? project.projectKey}
          to={pullRequestsUrl(project.projectKey)}
        >
          {project.projectName ?? project.projectKey}
        </Link>
      </ContentCell>
      <ContentCell>{projectTypeLabel(project.type)}</ContentCell>
      <NumericalCell>{receivedLabel(project)}</NumericalCell>
      <NumericalCell>
        <InlineBar color={MAGNITUDE_COLOR} max={max} value={project.pullRequestsAnalyzed} />
      </NumericalCell>
      <NumericalCell>{integer(project.analyses)}</NumericalCell>
      <NumericalCell>{integer(project.failedAnalyses + project.failedJobs)}</NumericalCell>
      <NumericalCell className="sw-whitespace-nowrap">
        {project.lastAnalysisAt ? <DateTimeFormatter date={project.lastAnalysisAt} short /> : '-'}
      </NumericalCell>
    </TableRow>
  );
}

const TYPE_COLUMNS = ['28%', '16%', '14%', '14%', '14%', '14%'];
const PROJECT_COLUMNS = ['28%', '16%', '10%', '10%', '10%', '10%', '16%'];

const TypeButton = styled.button`
  padding: 2px 6px;
  border: none;
  border-radius: 4px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;

  &:hover,
  &.selected {
    background-color: ${themeColor('dropdownMenuHover')};
    font-weight: 600;
  }
`;
