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

import { IconProject } from '@sonarsource/echoes-react';
import * as React from 'react';
import { translate } from '../../../helpers/l10n';
import { useOverviewData } from '../useOverviewData';
import { AnalyticsFilterState, AnalyticsProject, DEFAULT_FILTERS, filterProjects } from '../utils';
import AnalyticsCharts, { ProjectDimension } from './AnalyticsCharts';
import AnalyticsFilters from './AnalyticsFilters';
import AnalyticsSummary from './AnalyticsSummary';
import AnalyticsTable from './AnalyticsTable';
import { DashboardEmpty, DashboardSkeleton, LoadError, SkeletonBlock } from './DashboardStates';
import ProjectScorecard from './ProjectScorecard';
import TeamLeaderboard from './TeamLeaderboard';

interface Props {
  organization: string;
}

export default function AnalyticsDashboard({ organization }: Readonly<Props>) {
  const [now] = React.useState(() => new Date());
  const {
    effortMinutes,
    error,
    loadingIssues,
    loadingProjects,
    loadingTasks,
    matrices,
    projects,
    projectsFailed,
    reload,
    taskStatuses,
    totalProjects,
  } = useOverviewData(organization);
  const [filters, setFilters] = React.useState<AnalyticsFilterState>(DEFAULT_FILTERS);
  const [scorecard, setScorecard] = React.useState<AnalyticsProject>();

  const changeFilters = React.useCallback(
    (changes: Partial<AnalyticsFilterState>) =>
      setFilters((current) => ({ ...current, ...changes })),
    [],
  );
  const resetFilters = React.useCallback(() => setFilters(DEFAULT_FILTERS), []);

  // Each chart asks for the projects matching every filter but its own, some of them once per bar: each list is
  // computed once per filter change, which matters with tens of thousands of projects.
  const projectsIgnoring = React.useMemo(() => {
    const lists = new Map<ProjectDimension | undefined, AnalyticsProject[]>();
    return (dimension?: ProjectDimension) => {
      let list = lists.get(dimension);
      if (list === undefined) {
        list = filterProjects(projects, filters, { now, taskStatuses }, dimension);
        lists.set(dimension, list);
      }
      return list;
    };
  }, [projects, filters, now, taskStatuses]);
  const selectedProjects = React.useMemo(() => projectsIgnoring(), [projectsIgnoring]);

  if (loadingProjects) {
    return <ProjectsSkeleton />;
  }

  if (projectsFailed) {
    return <LoadError message={translate('analytics.projects.load_error')} onRetry={reload} />;
  }

  if (totalProjects === 0) {
    return (
      <DashboardEmpty
        description={translate('analytics.projects.empty.description')}
        icon={<IconProject />}
        title={translate('analytics.projects.empty.title')}
      />
    );
  }

  return (
    <>
      {error && (
        // The projects are there; only their issues or background tasks are missing.
        <LoadError
          message={translate('analytics.projects.partial_load_error')}
          onRetry={reload}
          retrying={loadingIssues || loadingTasks}
        />
      )}

      <AnalyticsFilters
        filters={filters}
        onChange={changeFilters}
        onReset={resetFilters}
        projects={projects}
      />

      <AnalyticsSummary
        filters={filters}
        loading={loadingIssues}
        matrices={matrices}
        now={now}
        onToggleQualityGate={(status) =>
          changeFilters({ qualityGate: filters.qualityGate === status ? undefined : status })
        }
        projects={selectedProjects}
        projectsForQualityGate={projectsIgnoring('qualityGate')}
        totalProjects={totalProjects}
      />

      <AnalyticsCharts
        filters={filters}
        loadingIssues={loadingIssues}
        loadingTasks={loadingTasks}
        matrices={matrices}
        now={now}
        onChange={changeFilters}
        organization={organization}
        projectsIgnoring={projectsIgnoring}
        taskStatuses={taskStatuses}
      />

      <TeamLeaderboard
        effortMinutes={effortMinutes}
        loading={loadingIssues || loadingTasks}
        matrices={matrices}
        now={now}
        onSelect={(tag) => changeFilters({ tag: filters.tag === tag ? undefined : tag })}
        projects={projectsIgnoring('tag')}
        selectedTag={filters.tag}
        taskStatuses={taskStatuses}
      />

      <AnalyticsTable
        filters={filters}
        loading={loadingIssues}
        matrices={matrices}
        onOpenScorecard={setScorecard}
        organization={organization}
        projects={selectedProjects}
        taskStatuses={taskStatuses}
      />

      {scorecard && (
        <ProjectScorecard
          analysisDate={scorecard.analysisDate}
          name={scorecard.name}
          onClose={() => setScorecard(undefined)}
          projectKey={scorecard.key}
        />
      )}
    </>
  );
}

/** The shape of the tab while the project list loads: filters, tiles, two rows of charts, the table. */
function ProjectsSkeleton() {
  return (
    <DashboardSkeleton>
      <SkeletonBlock className="sw-mb-6" style={{ height: 40 }} />
      <div className="sw-grid sw-grid-cols-3 sm:sw-grid-cols-5 sw-gap-4 sw-mb-6">
        {[0, 1, 2, 3, 4].map((i) => (
          <SkeletonBlock key={i} style={{ height: 104 }} />
        ))}
      </div>
      <div className="sw-grid sw-grid-cols-12 sw-gap-6 sw-mb-8">
        <SkeletonBlock className="sw-col-span-12 sm:sw-col-span-4" style={{ height: 320 }} />
        <SkeletonBlock className="sw-col-span-12 sm:sw-col-span-8" style={{ height: 320 }} />
        <SkeletonBlock className="sw-col-span-12 sm:sw-col-span-6" style={{ height: 280 }} />
        <SkeletonBlock className="sw-col-span-12 sm:sw-col-span-6" style={{ height: 280 }} />
      </div>
      <SkeletonBlock style={{ height: 400 }} />
    </DashboardSkeleton>
  );
}
