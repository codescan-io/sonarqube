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
import { searchProjects } from '../../../../api/components';
import { getValues } from '../../../../api/settings';
import handleRequiredAuthorization from '../../../../app/utils/handleRequiredAuthorization';
import { renderComponent } from '../../../../helpers/testReactTestingUtils';
import { GlobalSettingKeys } from '../../../../types/settings';
import { Organization } from '../../../../types/types';
import { AnalyticsApp } from '../AnalyticsApp';

jest.mock('../../../../api/settings', () => ({
  ...jest.requireActual('../../../../api/settings'),
  getValues: jest.fn(),
}));

jest.mock('../../../../app/utils/handleRequiredAuthorization', () => jest.fn());

jest.mock('../../../../api/components', () => ({
  ...jest.requireActual('../../../../api/components'),
  searchProjects: jest.fn(),
}));

// The dashboards load their own data; only the gate in front of them is under test here.
jest.mock('../ExecutiveBrief', () => {
  function ExecutiveBrief({ period }: { period: number }) {
    return (
      <div>
        executive brief{' '}
        <span>scope: {jest.requireActual('../../projectScope').useProjectScope() ?? 'all'}</span>
        <span>period: {period}</span>
      </div>
    );
  }

  return { __esModule: true, default: ExecutiveBrief };
});
jest.mock('../GovernanceDashboard', () => {
  function ComplianceReport() {
    return (
      <div>
        compliance dashboard{' '}
        <span>scope: {jest.requireActual('../../projectScope').useProjectScope() ?? 'all'}</span>
      </div>
    );
  }
  function AdministrationReport() {
    return <div>admin dashboard</div>;
  }

  return {
    __esModule: true,
    default: () => (
      <>
        <ComplianceReport />
        <AdministrationReport />
      </>
    ),
    ComplianceReport,
    AdministrationReport,
  };
});
jest.mock('../AnalyticsReport', () => {
  function AnalyticsReport() {
    return <div>report</div>;
  }

  return { __esModule: true, default: AnalyticsReport, tabContent: () => null };
});

const ADMIN: Organization = { kee: 'acme', name: 'Acme', actions: { admin: true } } as Organization;
const MEMBER: Organization = {
  kee: 'acme',
  name: 'Acme',
  actions: { admin: false },
} as Organization;

function mockFlag(value?: string) {
  jest
    .mocked(getValues)
    .mockResolvedValue(
      value === undefined
        ? []
        : [{ key: GlobalSettingKeys.CodescanAnalyticsEnabled, value, inherited: false }],
    );
}

beforeEach(() => {
  jest.mocked(getValues).mockReset();
  jest.mocked(handleRequiredAuthorization).mockReset();
  jest.mocked(searchProjects).mockResolvedValue({
    components: [{ key: 'shop', name: 'Shop' }],
    facets: [],
    organizations: [],
    paging: { pageIndex: 1, pageSize: 20, total: 1 },
  } as unknown as Awaited<ReturnType<typeof searchProjects>>);
});

it('shows the analytics page to an organization admin when the feature is on', async () => {
  mockFlag('true');
  renderAnalyticsApp(ADMIN);

  expect(await screen.findByText('executive brief')).toBeInTheDocument();
  expect(getValues).toHaveBeenCalledWith({ keys: [GlobalSettingKeys.CodescanAnalyticsEnabled] });
});

it.each([['false'], ['TRUE'], [undefined]])(
  'shows page not found, even to an organization admin, when the feature flag is %s',
  async (value) => {
    mockFlag(value);
    renderAnalyticsApp(ADMIN);

    expect(await screen.findByText('page_not_found')).toBeInTheDocument();
    expect(screen.queryByText('executive brief')).not.toBeInTheDocument();
    expect(handleRequiredAuthorization).not.toHaveBeenCalled();
  },
);

it('shows nothing while the feature flag is loading', async () => {
  jest.mocked(getValues).mockReturnValue(new Promise(() => {}));
  renderAnalyticsApp(ADMIN);

  await waitFor(() => expect(getValues).toHaveBeenCalled());
  expect(screen.queryByText('executive brief')).not.toBeInTheDocument();
  expect(screen.queryByText('page_not_found')).not.toBeInTheDocument();
});

it('asks a non-admin to authenticate when the feature is on', async () => {
  mockFlag('true');
  renderAnalyticsApp(MEMBER);

  await waitFor(() => expect(handleRequiredAuthorization).toHaveBeenCalled());
  expect(screen.queryByText('executive brief')).not.toBeInTheDocument();
});

it('scopes the tab to the project in the URL, and every project when none is', async () => {
  mockFlag('true');
  renderAnalyticsApp(ADMIN, '?project=shop');

  expect(await screen.findByText('scope: shop')).toBeInTheDocument();
});

it('starts again from every project when going to another tab or section', async () => {
  mockFlag('true');
  const user = userEvent.setup();
  renderAnalyticsApp(ADMIN, '?project=shop');
  expect(await screen.findByText('scope: shop')).toBeInTheDocument();

  await user.click(screen.getByRole('link', { name: 'analytics.nav.item.policy' }));

  expect(await screen.findByText('compliance dashboard')).toBeInTheDocument();
  expect(screen.getByText('scope: all')).toBeInTheDocument();
});

it('shows the last 7 or 30 days, 30 by default', async () => {
  mockFlag('true');
  const user = userEvent.setup();
  renderAnalyticsApp(ADMIN);
  expect(await screen.findByText('period: 30')).toBeInTheDocument();

  await user.click(screen.getByRole('radio', { name: 'analytics.quality.period.7' }));
  expect(await screen.findByText('period: 7')).toBeInTheDocument();

  await user.click(screen.getByRole('radio', { name: 'analytics.quality.period.30' }));
  expect(await screen.findByText('period: 30')).toBeInTheDocument();
});

it('reads the last 7 days from the URL', async () => {
  mockFlag('true');
  renderAnalyticsApp(ADMIN, '?period=7');

  expect(await screen.findByText('period: 7')).toBeInTheDocument();
});

it('opens the summary when the URL still names the projects tab', async () => {
  mockFlag('true');
  renderAnalyticsApp(ADMIN, '?tab=overview');

  expect(await screen.findByText('executive brief')).toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: 'analytics.nav.item.projects' }),
  ).not.toBeInTheDocument();
});

function renderAnalyticsApp(organization: Organization, search = '') {
  return renderComponent(
    <AnalyticsApp organization={organization} />,
    `/organizations/acme/analytics${search}`,
  );
}
