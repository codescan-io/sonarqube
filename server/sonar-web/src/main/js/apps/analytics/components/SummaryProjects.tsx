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

import * as React from 'react';
import { translate } from '../../../helpers/l10n';
import { useOverviewData } from '../useOverviewData';
import { AnalyticsProject, DEFAULT_FILTERS } from '../utils';
import AnalyticsTable from './AnalyticsTable';
import { LoadError, SkeletonBlock } from './DashboardStates';
import ProjectScorecard from './ProjectScorecard';

interface Props {
  organization: string;
}

/**
 * The projects table from the Projects page, at the end of the summary: search, sort, pagination and the scorecard.
 * Charts, filters and the team leaderboard stay on the full projects view used by the PDF.
 */
export default function SummaryProjects({ organization }: Readonly<Props>) {
  const {
    error,
    loadingIssues,
    loadingProjects,
    loadingTasks,
    matrices,
    projects,
    projectsFailed,
    reload,
    taskStatuses,
  } = useOverviewData(organization);
  const [scorecard, setScorecard] = React.useState<AnalyticsProject>();

  if (loadingProjects) {
    return <SkeletonBlock className="sw-mt-2" style={{ height: 320 }} />;
  }

  if (projectsFailed) {
    return <LoadError message={translate('analytics.projects.load_error')} onRetry={reload} />;
  }

  return (
    <div className="sw-mt-2">
      {error && (
        <LoadError
          message={translate('analytics.projects.partial_load_error')}
          onRetry={reload}
          retrying={loadingIssues || loadingTasks}
        />
      )}
      <AnalyticsTable
        filters={DEFAULT_FILTERS}
        loading={loadingIssues}
        matrices={matrices}
        onOpenScorecard={setScorecard}
        organization={organization}
        projects={projects}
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
    </div>
  );
}
