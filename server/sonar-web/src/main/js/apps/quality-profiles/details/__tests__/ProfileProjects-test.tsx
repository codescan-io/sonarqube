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

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getProfileProjects } from '../../../../api/quality-profiles';
import { mockQualityProfile } from '../../../../helpers/testMocks';
import { renderComponent } from '../../../../helpers/testReactTestingUtils';
import { Profile } from '../../types';
import ProfileProjects from '../ProfileProjects';

jest.mock('../../../../api/quality-profiles', () => ({
  getProfileProjects: jest.fn(),
}));

beforeEach(() => {
  jest.mocked(getProfileProjects).mockResolvedValue({
    more: false,
    paging: { pageIndex: 1, pageSize: 100, total: 1 },
    results: [{ key: 'project-1', name: 'Project One', selected: true }],
  });
});

afterEach(() => {
  jest.clearAllMocks();
});

it('should list the projects using a default profile below the default message', async () => {
  renderProfileProjects({ isDefault: true });

  expect(await screen.findByRole('link', { name: 'Project One' })).toBeInTheDocument();
  expect(screen.getByText('quality_profiles.projects_for_default')).toBeInTheDocument();
  expect(getProfileProjects).toHaveBeenCalledWith(
    expect.objectContaining({ key: 'profile-1', includeDefaultAssociations: true, p: 1 }),
  );
});

it('should not offer to change the projects of a default profile', async () => {
  renderProfileProjects({ isDefault: true, actions: { associateProjects: false } });

  expect(await screen.findByRole('link', { name: 'Project One' })).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'quality_profiles.change_projects' }),
  ).not.toBeInTheDocument();
});

it('should list the projects of a profile that is not the default without the default message', async () => {
  renderProfileProjects({ isDefault: false, actions: { associateProjects: true } });

  expect(await screen.findByRole('link', { name: 'Project One' })).toBeInTheDocument();
  expect(screen.queryByText('quality_profiles.projects_for_default')).not.toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'quality_profiles.change_projects' }),
  ).toBeInTheDocument();
  expect(getProfileProjects).toHaveBeenCalledWith(
    expect.not.objectContaining({ includeDefaultAssociations: true }),
  );
});

it('should search the projects using a default profile', async () => {
  const user = userEvent.setup();
  renderProfileProjects({ isDefault: true });
  expect(await screen.findByRole('link', { name: 'Project One' })).toBeInTheDocument();

  jest.mocked(getProfileProjects).mockResolvedValue({
    more: false,
    paging: { pageIndex: 1, pageSize: 100, total: 0 },
    results: [],
  });
  await user.type(screen.getByRole('searchbox'), 'unknown');

  expect(await screen.findByText('no_results_search')).toBeInTheDocument();
  expect(getProfileProjects).toHaveBeenLastCalledWith(
    expect.objectContaining({
      key: 'profile-1',
      includeDefaultAssociations: true,
      q: 'unknown',
      p: 1,
    }),
  );
  expect(screen.getByText('quality_profiles.projects_for_default')).toBeInTheDocument();
});

it('should ignore the reply to an older search text', async () => {
  const user = userEvent.setup();
  renderProfileProjects({ isDefault: true });
  expect(await screen.findByRole('link', { name: 'Project One' })).toBeInTheDocument();

  let replyToOlderSearch: (
    value: Awaited<ReturnType<typeof getProfileProjects>>,
  ) => void = () => {};
  jest
    .mocked(getProfileProjects)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        replyToOlderSearch = resolve;
      }),
    )
    .mockResolvedValueOnce({
      more: false,
      paging: { pageIndex: 1, pageSize: 100, total: 1 },
      results: [{ key: 'project-2', name: 'Project Two', selected: true }],
    });
  await user.type(screen.getByRole('searchbox'), 'two');
  expect(await screen.findByRole('link', { name: 'Project Two' })).toBeInTheDocument();

  replyToOlderSearch({
    more: false,
    paging: { pageIndex: 1, pageSize: 100, total: 1 },
    results: [{ key: 'project-3', name: 'Project Three', selected: true }],
  });

  expect(await screen.findByRole('link', { name: 'Project Two' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Project Three' })).not.toBeInTheDocument();
});

it('should ignore the reply to the previous profile', async () => {
  let replyToPreviousProfile: (
    value: Awaited<ReturnType<typeof getProfileProjects>>,
  ) => void = () => {};
  jest
    .mocked(getProfileProjects)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        replyToPreviousProfile = resolve;
      }),
    )
    .mockResolvedValueOnce({
      more: false,
      paging: { pageIndex: 1, pageSize: 100, total: 1 },
      results: [{ key: 'project-2', name: 'Project Two', selected: true }],
    });
  const { rerender } = renderComponent(
    <ProfileProjects
      organization="org-1"
      profile={mockQualityProfile({ key: 'profile-1', isDefault: true })}
    />,
  );
  rerender(
    <ProfileProjects
      organization="org-1"
      profile={mockQualityProfile({ key: 'profile-2', isDefault: false })}
    />,
  );
  expect(await screen.findByRole('link', { name: 'Project Two' })).toBeInTheDocument();

  replyToPreviousProfile({
    more: false,
    paging: { pageIndex: 1, pageSize: 100, total: 1 },
    results: [{ key: 'project-1', name: 'Project One', selected: true }],
  });

  expect(await screen.findByRole('link', { name: 'Project Two' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Project One' })).not.toBeInTheDocument();
});

it('should still show more after searching while more projects were loading', async () => {
  const user = userEvent.setup();
  jest.mocked(getProfileProjects).mockResolvedValue({
    more: true,
    paging: { pageIndex: 1, pageSize: 1, total: 2 },
    results: [{ key: 'project-1', name: 'Project One', selected: true }],
  });
  renderProfileProjects({ isDefault: true });
  const showMore = await screen.findByRole('button', { name: 'show_more' });

  let replyToOlderPage: (value: Awaited<ReturnType<typeof getProfileProjects>>) => void = () => {};
  jest.mocked(getProfileProjects).mockReturnValueOnce(
    new Promise((resolve) => {
      replyToOlderPage = resolve;
    }),
  );
  await user.click(showMore);
  await user.type(screen.getByRole('searchbox'), 'project');
  await waitFor(() =>
    expect(getProfileProjects).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'project' })),
  );
  expect(await screen.findByRole('link', { name: 'Project One' })).toBeInTheDocument();

  replyToOlderPage({
    more: false,
    paging: { pageIndex: 2, pageSize: 1, total: 2 },
    results: [{ key: 'project-3', name: 'Project Three', selected: true }],
  });

  expect(await screen.findByRole('button', { name: 'show_more' })).toBeEnabled();
  expect(screen.queryByRole('link', { name: 'Project Three' })).not.toBeInTheDocument();
});

it('should keep showing more as loading when an older search fails', async () => {
  const user = userEvent.setup();
  renderProfileProjects({ isDefault: true });
  expect(await screen.findByRole('link', { name: 'Project One' })).toBeInTheDocument();

  let failOlderSearch: (reason: Error) => void = () => {};
  jest
    .mocked(getProfileProjects)
    .mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        failOlderSearch = reject;
      }),
    )
    .mockResolvedValueOnce({
      more: true,
      paging: { pageIndex: 1, pageSize: 1, total: 2 },
      results: [{ key: 'project-1', name: 'Project One', selected: true }],
    })
    .mockReturnValueOnce(new Promise(() => {}));
  await user.type(screen.getByRole('searchbox'), 'pr');
  await waitFor(() =>
    expect(getProfileProjects).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'pr' })),
  );
  await user.type(screen.getByRole('searchbox'), 'o');
  await user.click(await screen.findByRole('button', { name: 'show_more' }));
  expect(getProfileProjects).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'pro', p: 2 }));

  failOlderSearch(new Error('older search failed'));
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

  expect(screen.getByRole('button', { name: 'show_more' })).toBeDisabled();
  expect(getProfileProjects).toHaveBeenCalledTimes(4);
});

it('should not search with fewer than 2 characters, like the projects page', async () => {
  const user = userEvent.setup();
  renderProfileProjects({ isDefault: true });
  expect(await screen.findByRole('link', { name: 'Project One' })).toBeInTheDocument();

  await user.type(screen.getByRole('searchbox'), 'u');
  await new Promise((resolve) => {
    setTimeout(resolve, 500);
  });

  expect(getProfileProjects).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('link', { name: 'Project One' })).toBeInTheDocument();
});

it('should search the projects of a profile that is not the default', async () => {
  const user = userEvent.setup();
  renderProfileProjects({ isDefault: false, actions: { associateProjects: true } });
  expect(await screen.findByRole('link', { name: 'Project One' })).toBeInTheDocument();

  jest.mocked(getProfileProjects).mockResolvedValue({
    more: false,
    paging: { pageIndex: 1, pageSize: 100, total: 0 },
    results: [],
  });
  await user.type(screen.getByRole('searchbox'), 'unknown');

  expect(await screen.findByText('no_results_search')).toBeInTheDocument();
  expect(getProfileProjects).toHaveBeenLastCalledWith(
    expect.objectContaining({ key: 'profile-1', q: 'unknown', p: 1 }),
  );
  expect(
    screen.getByRole('button', { name: 'quality_profiles.change_projects' }),
  ).toBeInTheDocument();
  expect(screen.queryByText('quality_profiles.projects_for_default')).not.toBeInTheDocument();
});

it('should reload only the project list when the profile becomes the default', async () => {
  const profile = mockQualityProfile({ key: 'profile-1', isDefault: false });
  const { rerender } = renderComponent(<ProfileProjects organization="org-1" profile={profile} />);
  expect(await screen.findByRole('link', { name: 'Project One' })).toBeInTheDocument();
  expect(screen.queryByText('quality_profiles.projects_for_default')).not.toBeInTheDocument();

  jest.mocked(getProfileProjects).mockResolvedValue({
    more: false,
    paging: { pageIndex: 1, pageSize: 100, total: 2 },
    results: [
      { key: 'project-1', name: 'Project One', selected: true },
      { key: 'project-2', name: 'Project Two', selected: true },
    ],
  });
  rerender(<ProfileProjects organization="org-1" profile={{ ...profile, isDefault: true }} />);

  expect(await screen.findByRole('link', { name: 'Project Two' })).toBeInTheDocument();
  expect(screen.getByText('quality_profiles.projects_for_default')).toBeInTheDocument();
  expect(getProfileProjects).toHaveBeenCalledTimes(2);
  expect(getProfileProjects).toHaveBeenLastCalledWith(
    expect.objectContaining({ includeDefaultAssociations: true }),
  );
});

it('should keep the search and the default projects when showing more', async () => {
  const user = userEvent.setup();
  renderProfileProjects({ isDefault: true });
  expect(await screen.findByRole('link', { name: 'Project One' })).toBeInTheDocument();

  jest.mocked(getProfileProjects).mockResolvedValue({
    more: true,
    paging: { pageIndex: 1, pageSize: 1, total: 2 },
    results: [{ key: 'project-1', name: 'Project One', selected: true }],
  });
  await user.type(screen.getByRole('searchbox'), 'project');
  const showMore = await screen.findByRole('button', { name: 'show_more' });

  jest.mocked(getProfileProjects).mockResolvedValueOnce({
    more: false,
    paging: { pageIndex: 2, pageSize: 1, total: 2 },
    results: [{ key: 'project-2', name: 'Project Two', selected: true }],
  });
  await user.click(showMore);

  expect(await screen.findByRole('link', { name: 'Project Two' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Project One' })).toBeInTheDocument();
  expect(getProfileProjects).toHaveBeenLastCalledWith(
    expect.objectContaining({
      key: 'profile-1',
      includeDefaultAssociations: true,
      q: 'project',
      p: 2,
    }),
  );
});

it('should clear the search when switching to another profile', async () => {
  const user = userEvent.setup();
  const { rerender } = renderComponent(
    <ProfileProjects
      organization="org-1"
      profile={mockQualityProfile({ key: 'profile-1', isDefault: true })}
    />,
  );
  expect(await screen.findByRole('link', { name: 'Project One' })).toBeInTheDocument();
  await user.type(screen.getByRole('searchbox'), 'project');
  await waitFor(() =>
    expect(getProfileProjects).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'project' })),
  );

  rerender(
    <ProfileProjects
      organization="org-1"
      profile={mockQualityProfile({ key: 'profile-2', isDefault: true })}
    />,
  );

  await waitFor(() =>
    expect(getProfileProjects).toHaveBeenLastCalledWith(
      expect.objectContaining({ key: 'profile-2', q: undefined, p: 1 }),
    ),
  );
  expect(screen.getByRole('searchbox')).toHaveValue('');
});

function renderProfileProjects(overrides: Partial<Profile>) {
  return renderComponent(
    <ProfileProjects
      organization="org-1"
      profile={mockQualityProfile({ key: 'profile-1', ...overrides })}
    />,
  );
}
