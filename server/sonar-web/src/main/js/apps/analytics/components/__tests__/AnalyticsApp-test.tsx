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

// The dashboards load their own data; only the gate in front of them is under test here.
jest.mock('../ExecutiveBrief', () => {
  function ExecutiveBrief() {
    return <div>executive brief</div>;
  }

  return { __esModule: true, default: ExecutiveBrief };
});
jest.mock('../GovernanceDashboard', () => {
  function GovernanceDashboard() {
    return <div>governance dashboard</div>;
  }

  return { __esModule: true, default: GovernanceDashboard };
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

function renderAnalyticsApp(organization: Organization) {
  return renderComponent(
    <AnalyticsApp organization={organization} />,
    '/organizations/acme/analytics',
  );
}
