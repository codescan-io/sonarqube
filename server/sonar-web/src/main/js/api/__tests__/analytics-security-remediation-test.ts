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

import { getJSON } from '~sonar-aligned/helpers/request';
import { getSecurityRemediation } from '../analytics';

jest.mock('~sonar-aligned/helpers/request', () => ({
  ...jest.requireActual('~sonar-aligned/helpers/request'),
  getJSON: jest.fn(),
}));

const PERIOD = { from: '2026-10-01', interval: 'week', timeZone: 'UTC', to: '2026-10-14' };

beforeEach(() => {
  jest.mocked(getJSON).mockReset();
  jest.mocked(getJSON).mockImplementation((_url, data) =>
    Promise.resolve(
      data?.include === 'open'
        ? {
            severities: [
              { open: 0, openPastSla: 0, severity: 'BLOCKER', slaDays: 30 },
              { oldestOpenAgeMs: 99, open: 4, openPastSla: 1, severity: 'HIGH', slaDays: 30 },
              { oldestOpenAgeMs: 5, open: 2, openPastSla: 0, severity: 'UNKNOWN', slaDays: 365 },
            ],
            totals: { open: 6, openPastSla: 1 },
          }
        : {
            completeFrom: '2026-09-14',
            period: PERIOD,
            previous: {
              complete: true,
              fixed: 1,
              fixedWithinSla: 1,
              from: '2026-09-17',
              to: '2026-09-30',
            },
            retentionDays: 30,
            severities: [
              { fixed: 0, fixedWithinSla: 0, severity: 'BLOCKER', slaDays: 30 },
              { fixed: 3, fixedWithinSla: 2, medianTimeToFixMs: 7, severity: 'HIGH', slaDays: 30 },
            ],
            timeline: [{ date: '2026-10-01', fixed: 3, fixedWithinSla: 2 }],
            totals: { averageTimeToFixMs: 8, fixed: 3, fixedWithinSla: 2, medianTimeToFixMs: 7 },
          },
    ),
  );
});

it('merges the fixes of the period with the issues still open, severity by severity', async () => {
  const result = await getSecurityRemediation({ from: '2026-10-01', organization: 'org-a' });

  expect(result.period).toEqual(PERIOD);
  expect(result.totals).toEqual({
    averageTimeToFixMs: 8,
    fixed: 3,
    fixedWithinSla: 2,
    medianTimeToFixMs: 7,
    open: 6,
    openPastSla: 1,
  });
  expect(result.severities).toEqual([
    { fixed: 0, fixedWithinSla: 0, open: 0, openPastSla: 0, severity: 'BLOCKER', slaDays: 30 },
    {
      fixed: 3,
      fixedWithinSla: 2,
      medianTimeToFixMs: 7,
      oldestOpenAgeMs: 99,
      open: 4,
      openPastSla: 1,
      severity: 'HIGH',
      slaDays: 30,
    },
    // only open issues have it: it comes last, without fixes
    {
      fixed: 0,
      fixedWithinSla: 0,
      oldestOpenAgeMs: 5,
      open: 2,
      openPastSla: 0,
      severity: 'UNKNOWN',
      slaDays: 365,
    },
  ]);
});

it('counts the open issues once for every period, and asks for the fixes of each', async () => {
  await getSecurityRemediation({ from: '2026-10-01', organization: 'org-b', project: 'shop' });
  await getSecurityRemediation({ from: '2026-09-01', organization: 'org-b', project: 'shop' });

  const includes = jest.mocked(getJSON).mock.calls.map(([, data]) => data?.include);
  expect(includes.filter((include) => include === 'open')).toHaveLength(1);
  expect(includes.filter((include) => include === 'fixes')).toHaveLength(2);
  expect(getJSON).toHaveBeenCalledWith('/api/analytics/security_remediation', {
    include: 'open',
    organization: 'org-b',
    project: 'shop',
  });
});
