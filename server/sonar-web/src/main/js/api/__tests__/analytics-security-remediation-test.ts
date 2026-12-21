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
import { searchIssues } from '../issues';

jest.mock('~sonar-aligned/helpers/request', () => ({
  ...jest.requireActual('~sonar-aligned/helpers/request'),
  getJSON: jest.fn(),
}));

jest.mock('../issues', () => ({
  searchIssues: jest.fn(),
}));

const PERIOD = { from: '2026-10-01', interval: 'week', timeZone: 'UTC', to: '2026-10-14' };
const DAY_MS = 24 * 60 * 60 * 1000;

function issuesFacet(values: Array<{ count: number; val: string }>) {
  return {
    components: [],
    effortTotal: 0,
    facets: [{ property: 'impactSeverities', values }],
    issues: [],
    languages: [],
    paging: { pageIndex: 1, pageSize: 1, total: 0 },
    rules: [],
    users: [],
  };
}

beforeEach(() => {
  jest.mocked(getJSON).mockReset();
  jest.mocked(searchIssues).mockReset();
  jest.mocked(getJSON).mockResolvedValue({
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
  });
  jest.mocked(searchIssues).mockImplementation((query: Record<string, unknown>) => {
    if (query.s === 'CREATION_DATE') {
      const severity = query.impactSeverities;
      const ageMs = severity === 'HIGH' ? 99 : 5;
      return Promise.resolve({
        ...issuesFacet([]),
        issues: [
          {
            creationDate: new Date(Date.now() - ageMs).toISOString(),
            key: 'i1',
          },
        ],
      });
    }
    if (query.createdBefore !== undefined) {
      // past SLA: only HIGH is past its 30-day cutoff among known severities
      return Promise.resolve(
        issuesFacet([
          { val: 'BLOCKER', count: 0 },
          { val: 'HIGH', count: 1 },
          { val: 'UNKNOWN', count: 0 },
        ]),
      );
    }
    return Promise.resolve(
      issuesFacet([
        { val: 'BLOCKER', count: 0 },
        { val: 'HIGH', count: 4 },
        { val: 'UNKNOWN', count: 2 },
      ]),
    );
  });
});

it('merges period fixes with open counts from issues/search, severity by severity', async () => {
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
  expect(result.severities).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        fixed: 0,
        fixedWithinSla: 0,
        open: 0,
        openPastSla: 0,
        severity: 'BLOCKER',
        slaDays: 30,
      }),
      expect.objectContaining({
        fixed: 3,
        fixedWithinSla: 2,
        medianTimeToFixMs: 7,
        oldestOpenAgeMs: expect.any(Number),
        open: 4,
        openPastSla: 1,
        severity: 'HIGH',
        slaDays: 30,
      }),
      expect.objectContaining({
        fixed: 0,
        fixedWithinSla: 0,
        oldestOpenAgeMs: expect.any(Number),
        open: 2,
        openPastSla: 0,
        severity: 'UNKNOWN',
        slaDays: 365,
      }),
    ]),
  );
  expect(result.severities.find((s) => s.severity === 'HIGH')?.oldestOpenAgeMs).toBeLessThan(
    DAY_MS,
  );
  expect(getJSON).toHaveBeenCalledWith(
    '/api/analytics/security_remediation',
    expect.objectContaining({ include: 'fixes', organization: 'org-a' }),
  );
  expect(getJSON).toHaveBeenCalledWith(
    '/api/analytics/security_remediation',
    expect.not.objectContaining({ slaDays: expect.anything() }),
  );
  expect(getJSON).not.toHaveBeenCalledWith(
    '/api/analytics/security_remediation',
    expect.objectContaining({ include: 'open' }),
  );
  expect(searchIssues).toHaveBeenCalledWith(
    expect.objectContaining({
      facets: 'impactSeverities',
      impactSoftwareQualities: 'SECURITY',
      issueStatuses: 'OPEN,CONFIRMED',
      organization: 'org-a',
    }),
  );
});

it('loads open counts once for every period, and asks for the fixes of each', async () => {
  await getSecurityRemediation({ from: '2026-10-01', organization: 'org-b', project: 'shop' });
  const openCallsAfterFirst = jest.mocked(searchIssues).mock.calls.length;

  await getSecurityRemediation({ from: '2026-09-01', organization: 'org-b', project: 'shop' });

  // open path is cached by org+project: no further issues/search for the second period
  expect(jest.mocked(searchIssues).mock.calls.length).toBe(openCallsAfterFirst);
  expect(
    jest.mocked(getJSON).mock.calls.filter(([, data]) => data?.include === 'fixes'),
  ).toHaveLength(2);
  expect(searchIssues).toHaveBeenCalledWith(
    expect.objectContaining({
      issueStatuses: 'OPEN,CONFIRMED',
      organization: 'org-b',
      projects: 'shop',
    }),
  );
});

it('sends a saved SLA and counts open issues against those days', async () => {
  localStorage.setItem(
    'analytics.slaDays.org-sla',
    JSON.stringify({ BLOCKER: 7, HIGH: 7, MEDIUM: 14, LOW: 21, INFO: 28 }),
  );

  const result = await getSecurityRemediation({ from: '2026-10-01', organization: 'org-sla' });

  expect(getJSON).toHaveBeenCalledWith(
    '/api/analytics/security_remediation',
    expect.objectContaining({
      include: 'fixes',
      organization: 'org-sla',
      slaDays: 'BLOCKER:7,HIGH:7,MEDIUM:14,LOW:21,INFO:28',
    }),
  );
  expect(result.severities.find((severity) => severity.severity === 'HIGH')).toEqual(
    expect.objectContaining({ openPastSla: 1, slaDays: 7 }),
  );
  expect(result.severities.find((severity) => severity.severity === 'INFO')?.slaDays).toBe(28);
  localStorage.removeItem('analytics.slaDays.org-sla');
});

it('an explicit SLA overrides the one saved for the organization', async () => {
  localStorage.setItem('analytics.slaDays.org-override', JSON.stringify({ HIGH: 7 }));

  const result = await getSecurityRemediation({
    from: '2026-10-01',
    organization: 'org-override',
    slaDays: { HIGH: 9 },
  });

  expect(getJSON).toHaveBeenCalledWith(
    '/api/analytics/security_remediation',
    expect.objectContaining({
      slaDays: 'BLOCKER:30,HIGH:9,MEDIUM:90,LOW:180,INFO:365',
    }),
  );
  expect(result.severities.find((severity) => severity.severity === 'HIGH')?.slaDays).toBe(9);
  expect(result.severities.find((severity) => severity.severity === 'BLOCKER')?.slaDays).toBe(30);
  localStorage.removeItem('analytics.slaDays.org-override');
});
