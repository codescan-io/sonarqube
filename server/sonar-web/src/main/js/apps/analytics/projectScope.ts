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
import { OrganizationHealth } from '../../api/codescan-analytics';
import { Query, getOrgIssuesUrl } from '../../helpers/urls';

/** The URL parameter naming the project the page is scoped to; absent for every project of the organization. */
export const PROJECT_PARAM = 'project';

/**
 * The project every tab and section is scoped to, by key; undefined for every project of the organization. Provided by
 * the page and by the PDF report, so a panel reads it wherever it is drawn.
 */
export const ProjectScopeContext = React.createContext<string | undefined>(undefined);

export function useProjectScope() {
  return React.useContext(ProjectScopeContext);
}

/** The request parameter for a scope: none for every project, so unscoped requests stay as they were, and cached. */
export function scopeParam(project: string | undefined): { project?: string } {
  return project === undefined ? {} : { project };
}

/** The entries of a per-project list that the scope covers: every one for every project, else that project's. */
export function inScope<T extends { key?: string; projectKey?: string }>(
  items: T[],
  project: string | undefined,
): T[] {
  return project === undefined
    ? items
    : items.filter((item) => (item.projectKey ?? item.key) === project);
}

/**
 * The organization's health narrowed to one project. The health service answers for the whole organization only, but
 * lists its projects one by one: the project's own score, movers, quality gate changes and root causes are kept. Its
 * weekly trend averages every project and cannot be split, so it is left out.
 */
export function healthInScope(
  health: OrganizationHealth,
  project: string | undefined,
): OrganizationHealth {
  if (project === undefined) {
    return health;
  }
  const own = [...health.lowest, ...health.movers].find((entry) => entry.projectKey === project);
  return {
    lowest: inScope(health.lowest, project),
    movers: inScope(health.movers, project),
    projectsScored: own ? 1 : 0,
    qualityGateChanges: inScope(health.qualityGateChanges, project),
    rootCauses: inScope(health.rootCauses, project),
    score: own?.score,
    trend: [],
  };
}

/** An issues page query, narrowed to the scope's project. */
export function issuesQueryInScope(query: Query, project: string | undefined): Query {
  return project === undefined ? query : { ...query, projects: project };
}

/** Links to the organization's issues page that keep the page's project scope, so a count opens the issues it counts. */
export function useScopedIssuesUrl() {
  const project = useProjectScope();
  return React.useCallback(
    (query: Query, organization?: string) =>
      getOrgIssuesUrl(issuesQueryInScope(query, project), organization),
    [project],
  );
}
