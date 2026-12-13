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

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderComponent } from '../../../../helpers/testReactTestingUtils';
import { ReportGroup } from '../../governance';
import { AnalyticsSection, AnalyticsTab } from '../../report';
import AnalyticsSidebar from '../AnalyticsSidebar';

it('groups the pages by audience and opens a section on its tab', async () => {
  const user = userEvent.setup();
  const onNavigate = jest.fn();
  renderComponent(<AnalyticsSidebar onNavigate={onNavigate} tab={AnalyticsTab.Summary} />);

  expect(screen.getByRole('group', { name: 'analytics.nav.group.compliance' })).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'analytics.nav.group.security' })).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'analytics.nav.group.admin' })).toBeInTheDocument();

  await user.click(screen.getByText('analytics.nav.item.scan'));
  expect(onNavigate).toHaveBeenLastCalledWith(
    AnalyticsTab.Governance,
    AnalyticsSection.ScanComparison,
  );

  await user.click(screen.getByText('analytics.nav.item.activity'));
  expect(onNavigate).toHaveBeenLastCalledWith(AnalyticsTab.Activity, undefined);
});

it('marks the entry of the open section as current', () => {
  renderComponent(
    <AnalyticsSidebar
      onNavigate={jest.fn()}
      section={AnalyticsSection.Audit}
      tab={AnalyticsTab.Governance}
    />,
  );

  expect(screen.getByRole('link', { name: /analytics\.nav\.item\.audit/ })).toHaveAttribute(
    'aria-current',
    'true',
  );
  expect(screen.getByRole('link', { name: /analytics\.nav\.item\.policy/ })).not.toHaveAttribute(
    'aria-current',
    'true',
  );
});

it('downloads the ready-made report of a group', async () => {
  const user = userEvent.setup();
  const onDownload = jest.fn();
  renderComponent(
    <AnalyticsSidebar onDownload={onDownload} onNavigate={jest.fn()} tab={AnalyticsTab.Summary} />,
  );

  await user.click(
    screen.getByRole('button', {
      name: 'analytics.nav.download.analytics.nav.group.security',
    }),
  );
  expect(onDownload).toHaveBeenCalledWith(ReportGroup.Security);
});
