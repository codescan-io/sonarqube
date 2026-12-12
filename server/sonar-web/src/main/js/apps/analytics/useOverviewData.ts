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
import { getProjectIssues } from '../../api/analytics';
import { TaskStatuses } from '../../types/tasks';
import { useRetry } from './components/DashboardStates';
import { useProjectScope } from './projectScope';
import {
  AnalyticsProject,
  IssueMatrix,
  fetchBackgroundTaskStatuses,
  fetchIssueMatrices,
  fetchOrganizationProjects,
} from './utils';

const NO_PROJECTS: AnalyticsProject[] = [];

export interface OverviewData {
  /** Estimated minutes to fix the open issues of each project. */
  effortMinutes: Record<string, number>;
  /** Something failed: the projects, their issues or their background tasks. */
  error: boolean;
  loadingIssues: boolean;
  loadingProjects: boolean;
  loadingTasks: boolean;
  matrices: Record<string, IssueMatrix>;
  projects: AnalyticsProject[];
  /** The project list itself failed, so there is nothing to show. */
  projectsFailed: boolean;
  /** Loads everything again, after a failure. */
  reload: () => void;
  taskStatuses: Record<string, TaskStatuses>;
  totalProjects: number;
}

/**
 * Every project of the organization with its quality gate, open issues, remediation effort and background task
 * status. Projects come first, so the page can render; issues and tasks follow, each in one request.
 */
export function useOverviewData(organization: string): OverviewData {
  // the page's project scope: the tab is drawn again for another one, so it holds for the hook's life
  const project = useProjectScope();
  const [projects, setProjects] = React.useState<AnalyticsProject[]>([]);
  const [totalProjects, setTotalProjects] = React.useState(0);
  const [loadingProjects, setLoadingProjects] = React.useState(true);
  const [matrices, setMatrices] = React.useState<Record<string, IssueMatrix>>({});
  const [effortMinutes, setEffortMinutes] = React.useState<Record<string, number>>({});
  const [loadingIssues, setLoadingIssues] = React.useState(false);
  const [taskStatuses, setTaskStatuses] = React.useState<Record<string, TaskStatuses>>({});
  const [loadingTasks, setLoadingTasks] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [projectsFailed, setProjectsFailed] = React.useState(false);
  const [attempt, reload] = useRetry();

  const loadedOrganization = React.useRef(organization);
  // The organization the projects in state belong to
  const [projectsOf, setProjectsOf] = React.useState(organization);
  // The organization the state was last reset and asked for: until the effect below has run for a new organization,
  // the state is still the previous one's.
  const [requestedFor, setRequestedFor] = React.useState(organization);

  React.useEffect(() => {
    let active = true;
    setRequestedFor(organization);
    // Another organization: nothing of the previous one may show, or be asked for with the new one, while it loads.
    if (loadedOrganization.current !== organization) {
      loadedOrganization.current = organization;
      setProjects([]);
      setTotalProjects(0);
      setMatrices({});
      setEffortMinutes({});
      setTaskStatuses({});
      // the previous organization's issue and task loads were dropped; one with no projects starts none of its own
      setLoadingIssues(false);
      setLoadingTasks(false);
    }
    setLoadingProjects(true);
    setError(false);
    setProjectsFailed(false);
    // The issues do not depend on the project list: ask for them now, so they load while the project pages come in.
    // The second effect gets the same answer from the cache. Task statuses are not cached, so they are asked for once,
    // by the second effect.
    getProjectIssues(organization).catch(() => undefined);
    fetchOrganizationProjects(organization, project).then(
      (result) => {
        if (active) {
          setProjects(result.projects);
          setProjectsOf(organization);
          setTotalProjects(result.total);
          setLoadingProjects(false);
        }
      },
      () => {
        if (active) {
          setError(true);
          setProjectsFailed(true);
          setLoadingProjects(false);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [organization, project, attempt]);

  // Issues and background tasks are loaded once for every project; all filtering after
  // that happens in the browser, so clicking around the charts is instant.
  React.useEffect(() => {
    // Right after the organization changes, the projects are still those of the previous one: wait for the new ones.
    if (projects.length === 0 || projectsOf !== organization) {
      return undefined;
    }
    let active = true;
    const keys = projects.map((p) => p.key);
    setLoadingIssues(true);
    setLoadingTasks(true);
    fetchIssueMatrices(organization, keys).then(
      (result) => {
        if (active) {
          setMatrices(result.matrices);
          setEffortMinutes(result.effortMinutes);
          setLoadingIssues(false);
        }
      },
      () => {
        if (active) {
          setError(true);
          setLoadingIssues(false);
        }
      },
    );
    fetchBackgroundTaskStatuses(organization, keys).then(
      (statuses) => {
        if (active) {
          setTaskStatuses(statuses);
          setLoadingTasks(false);
        }
      },
      () => {
        if (active) {
          setError(true);
          setLoadingTasks(false);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [organization, projects, projectsOf]);

  if (requestedFor !== organization) {
    // the render right after the organization changed: show it loading, never the previous organization's data
    return {
      effortMinutes: {},
      error: false,
      loadingIssues: false,
      loadingProjects: true,
      loadingTasks: false,
      matrices: {},
      projects: NO_PROJECTS,
      projectsFailed: false,
      reload,
      taskStatuses: {},
      totalProjects: 0,
    };
  }

  return {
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
  };
}
