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

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  getExceptions,
  getIssueResolutions,
  getOrganizationActivity,
  getProjectIssues,
  getProjectQualityGates,
  getProjectTaskStatuses,
  getQualityTrend,
  getSecurityRemediation,
} from '../../../../api/analytics';
import { getOrganizationHealth } from '../../../../api/codescan-analytics';
import { searchProjects } from '../../../../api/components';
import { renderComponent } from '../../../../helpers/testReactTestingUtils';
import ExecutiveBrief from '../ExecutiveBrief';

jest.mock('../../../../api/analytics', () => ({
  HEALTH_SIGNALS: jest.requireActual('../../../../api/analytics').HEALTH_SIGNALS,
  getExceptions: jest.fn(),
  getIssueResolutions: jest.fn(),
  getOrganizationActivity: jest.fn(),
  getProjectIssues: jest.fn(),
  getProjectQualityGates: jest.fn(),
  getProjectTaskStatuses: jest.fn(),
  getQualityTrend: jest.fn(),
  getSecurityRemediation: jest.fn(),
}));

jest.mock('../../../../api/codescan-analytics', () => ({
  getOrganizationHealth: jest.fn(),
}));
jest.mock('../../../../api/components', () => ({ searchProjects: jest.fn() }));

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

const DAY = 24 * 60 * 60 * 1000;
const recent = new Date(Date.now() - DAY).toISOString();
const period = { from: '2026-09-15', to: '2026-10-14', timeZone: 'UTC', interval: 'day' as const };
const stats = (success: number, failed: number) => ({
  canceled: 0,
  failed,
  projects: 2,
  success,
  total: success + failed,
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getExceptions).mockResolvedValue({
    exceptions: [],
    paging: { pageIndex: 1, pageSize: 1, total: 0 },
    summary: {
      accepted: 40,
      exception: 2,
      expired: 3,
      expiringSoon: 6,
      falsePositive: 8,
      hotspotsToReview: 15,
      soonDays: 30,
      withoutExpiry: 20,
    },
  });
  jest.mocked(getQualityTrend).mockResolvedValue({
    period,
    timeline: [
      {
        date: '2026-09-15',
        projects: 2,
        passed: 1,
        failed: 1,
        openIssues: 100,
        vulnerabilities: 10,
        blockerIssues: 1,
        remediationEffortMinutes: 6000,
      },
      {
        date: '2026-10-14',
        projects: 2,
        passed: 2,
        failed: 0,
        openIssues: 80,
        vulnerabilities: 5,
        blockerIssues: 0,
        remediationEffortMinutes: 4800,
      },
    ],
  });
  jest.mocked(getIssueResolutions).mockResolvedValue({
    completeFrom: '2026-09-14',
    period,
    retentionDays: 30,
    timeline: [],
    totals: {
      accepted: 0,
      falsePositive: 0,
      fixed: 40,
      fixedByAnalysis: 40,
      introduced: 20,
      netChange: -20,
      removed: 0,
      reopened: 0,
      resolved: 40,
    },
  });
  jest.mocked(getSecurityRemediation).mockResolvedValue({
    completeFrom: '2026-09-14',
    period,
    previous: {
      averageTimeToFixMs: 20 * DAY,
      complete: true,
      fixed: 4,
      fixedWithinSla: 2,
      from: '2026-08-16',
      medianTimeToFixMs: 20 * DAY,
      to: '2026-09-14',
    },
    retentionDays: 30,
    severities: [],
    timeline: [],
    totals: {
      averageTimeToFixMs: 10 * DAY,
      fixed: 5,
      fixedWithinSla: 4,
      medianTimeToFixMs: 10 * DAY,
      open: 6,
      openPastSla: 2,
    },
  });
  jest.mocked(getOrganizationActivity).mockResolvedValue({
    analyses: stats(95, 5),
    period,
    previous: { analyses: stats(80, 20), from: '2026-08-16', to: '2026-09-14' },
    targets: [],
    taskTypes: [],
    timeline: [],
    totalProjects: 2,
  } as never);
  jest.mocked(getOrganizationHealth).mockResolvedValue({
    lowest: [],
    movers: [],
    projectsScored: 0,
    qualityGateChanges: [
      { date: 1, projectKey: 'web', projectName: 'Web Portal', status: 'Failed' },
    ],
    rootCauses: [],
    trend: [],
  });
  jest.mocked(searchProjects).mockResolvedValue({
    components: [
      { key: 'api', name: 'Payments API', tags: ['payments'], analysisDate: recent },
      { key: 'web', name: 'Web Portal', tags: ['web'], analysisDate: recent },
    ],
    facets: [],
    organizations: [],
    paging: { pageIndex: 1, pageSize: 500, total: 2 },
  } as never);
  jest.mocked(getProjectQualityGates).mockResolvedValue({
    projects: [
      { key: 'api', status: 'OK' },
      { key: 'web', status: 'ERROR' },
    ],
  });
  jest.mocked(getProjectIssues).mockResolvedValue({
    // the same as the last point of the trend: 80 open issues, 5 vulnerabilities, 80 hours
    projects: [
      {
        key: 'web',
        effortMinutes: 4800,
        issues: { VULNERABILITY: { CRITICAL: 2, MAJOR: 3 }, CODE_SMELL: { MINOR: 75 } },
      },
    ],
  });
  jest.mocked(getProjectTaskStatuses).mockResolvedValue({ projects: [] });
});

it('writes what changed, without an organization health grade', async () => {
  renderComponent(<ExecutiveBrief organization="acme" period={30} />);

  expect(await screen.findByText('analytics.brief.insights')).toBeInTheDocument();
  expect(screen.queryByText('analytics.health.title')).not.toBeInTheDocument();
  expect(screen.getByText('analytics.brief.insight.past_sla.2.6')).toBeInTheDocument();
  expect(
    screen.getByText('analytics.brief.insight.gate_failures.1.Web Portal'),
  ).toBeInTheDocument();
  expect(
    screen.getByText(
      'analytics.brief.insight.mttr_faster.analytics.brief.days.10.analytics.brief.days.20',
    ),
  ).toBeInTheDocument();
  expect(
    within(screen.getByRole('group', { name: 'analytics.security.mttr' })).getByText(
      'analytics.brief.days.10',
    ),
  ).toBeInTheDocument();
});

it('lists where to act and the projects table, without a teams section', async () => {
  renderComponent(<ExecutiveBrief organization="acme" period={30} />);

  // failing quality gate and 2 critical vulnerabilities; the name is also a row of the projects table
  expect(await screen.findAllByText('Web Portal')).not.toHaveLength(0);
  expect(
    await screen.findByText(
      'analytics.focus.reason.quality_gate_failed · analytics.focus.reason.vulnerabilities.2',
    ),
  ).toBeInTheDocument();
  expect(await screen.findByText('analytics.table.title')).toBeInTheDocument();
  expect(screen.queryByText('analytics.teams.title')).not.toBeInTheDocument();
  expect(screen.queryByText('analytics.brief.teams.leading')).not.toBeInTheDocument();
});

it('still writes the brief when CodeScan services do not answer', async () => {
  jest.mocked(getOrganizationHealth).mockRejectedValue(new Error('not deployed'));
  renderComponent(<ExecutiveBrief organization="acme" period={30} />);

  expect(await screen.findByText('analytics.brief.insight.past_sla.2.6')).toBeInTheDocument();
  expect(screen.queryByText(/gate_failures/)).not.toBeInTheDocument();
});

it('loads the period it is given', async () => {
  renderComponent(<ExecutiveBrief organization="acme" period={90} />);
  await screen.findByText('analytics.brief.insights');

  expect(getQualityTrend).toHaveBeenLastCalledWith(expect.objectContaining({ interval: 'week' }));
  expect(getOrganizationHealth).toHaveBeenLastCalledWith('acme');
});

it('opens with the headline cards', async () => {
  renderComponent(<ExecutiveBrief organization="acme" period={30} />);

  const exceptions = within(
    await screen.findByRole('button', { name: /^analytics\.brief\.headline\.exceptions / }),
  );
  // accepted, exceptions and false positives
  expect(exceptions.getByText('50')).toBeInTheDocument();
  expect(
    exceptions.getByText('analytics.brief.headline.exceptions.footnote.6.30'),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('group', { name: 'analytics.brief.headline.review' }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole('group', { name: 'analytics.brief.headline.compliance' }),
  ).toBeInTheDocument();
  expect(getExceptions).toHaveBeenCalledWith(expect.objectContaining({ organization: 'acme' }));
});

it('opens the issues behind total findings, release blockers and exceptions', async () => {
  const user = userEvent.setup();
  renderComponent(<ExecutiveBrief organization="acme" period={30} />);

  await user.click(
    await screen.findByRole('button', { name: /^analytics\.brief\.headline\.findings / }),
  );
  expect(mockNavigate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      pathname: '/organizations/acme/issues',
      search: expect.stringContaining('issueStatuses=OPEN%2CCONFIRMED'),
    }),
  );

  await user.click(screen.getByRole('button', { name: /^analytics\.brief\.headline\.blockers / }));
  expect(mockNavigate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      pathname: '/organizations/acme/issues',
      search: expect.stringMatching(
        /issueStatuses=OPEN%2CCONFIRMED.*severities=BLOCKER%2CCRITICAL|severities=BLOCKER%2CCRITICAL.*issueStatuses=OPEN%2CCONFIRMED/,
      ),
    }),
  );

  await user.click(
    screen.getByRole('button', { name: /^analytics\.brief\.headline\.exceptions / }),
  );
  expect(mockNavigate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      pathname: '/organizations/acme/issues',
      search: expect.stringContaining('issueStatuses=ACCEPTED%2CEXCEPTION%2CFALSE_POSITIVE'),
    }),
  );
});
