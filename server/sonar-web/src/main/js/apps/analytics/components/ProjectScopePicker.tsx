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

import { IconProject, InputSize, SelectAsync } from '@sonarsource/echoes-react';
import * as React from 'react';
import { searchProjects } from '../../../api/components';
import { translate } from '../../../helpers/l10n';

/** The option standing for every project of the organization: the select needs a value for it. */
const ALL_PROJECTS = '__all__';
/** Projects listed at once: the rest are found by typing. */
const PROJECTS_SHOWN = 20;

type ProjectOption = { label: string; value: string };

/** The project search filter: a query of fewer than two characters lists any project. */
function projectFilter(query: string) {
  return query.length >= 2 ? `query = "${query.replace(/"/g, '')}"` : undefined;
}

interface Props {
  onChange: (project: string | undefined) => void;
  organization: string;
  /** The project the page is scoped to, by key; undefined for every project. */
  project?: string;
}

/** Scopes every tab and section of the page to one project, or to every project of the organization. */
export default function ProjectScopePicker({ onChange, organization, project }: Readonly<Props>) {
  const [found, setFound] = React.useState<ProjectOption[]>([]);
  // The picked project's name, kept while searches list other projects, so the field always shows it.
  const [picked, setPicked] = React.useState<ProjectOption>();
  const [loading, setLoading] = React.useState(false);
  const searchRequest = React.useRef(0);

  const search = React.useCallback(
    (query: string) => {
      // only the answer to the latest query is shown, whatever order the answers come back in
      searchRequest.current += 1;
      const request = searchRequest.current;
      setLoading(true);
      searchProjects({ organization, filter: projectFilter(query), ps: PROJECTS_SHOWN }).then(
        ({ components }) => {
          if (request === searchRequest.current) {
            setFound(components.map((c) => ({ label: c.name, value: c.key })));
            setLoading(false);
          }
        },
        () => {
          if (request === searchRequest.current) {
            setFound([]);
            setLoading(false);
          }
        },
      );
    },
    [organization],
  );

  React.useEffect(() => {
    search('');
  }, [search]);

  // A project named by the URL may not be among the first ones listed: its name is looked up by its key.
  React.useEffect(() => {
    if (project === undefined || picked?.value === project) {
      return undefined;
    }
    let active = true;
    searchProjects({ organization, filter: projectFilter(project), ps: PROJECTS_SHOWN }).then(
      ({ components }) => {
        const match = components.find((c) => c.key === project);
        if (active) {
          setPicked({ label: match?.name ?? project, value: project });
        }
      },
      () => {
        if (active) {
          setPicked({ label: project, value: project });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [organization, picked?.value, project]);

  const options = React.useMemo(() => {
    const all = { label: translate('analytics.filter.all_projects'), value: ALL_PROJECTS };
    const current = project !== undefined && picked?.value === project ? [picked] : [];
    return [
      all,
      ...current,
      ...found.filter((option) => !current.some(({ value }) => value === option.value)),
    ];
  }, [found, picked, project]);

  return (
    <SelectAsync
      ariaLabel={translate('analytics.project_scope')}
      className="sw-w-abs-300"
      data={options}
      isLoading={loading}
      isNotClearable
      onChange={(value, option) => {
        if (value === null || value === ALL_PROJECTS) {
          onChange(undefined);
        } else {
          setPicked({ label: option.label, value });
          onChange(value);
        }
      }}
      onSearch={search}
      placeholder={translate('analytics.filter.all_projects')}
      size={InputSize.Medium}
      value={project ?? ALL_PROJECTS}
      valueIcon={<IconProject />}
    />
  );
}
