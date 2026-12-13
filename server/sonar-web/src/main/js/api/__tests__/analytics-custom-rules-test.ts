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
import { getCustomRules } from '../analytics';

jest.mock('~sonar-aligned/helpers/request', () => ({
  ...jest.requireActual('~sonar-aligned/helpers/request'),
  getJSON: jest.fn(),
}));

const PERIOD = { from: '2026-10-12', interval: 'day', timeZone: 'Z', to: '2026-10-13' };
const ISSUES = { accepted: 0, falsePositive: 0, fixed: 0, open: 3, openBySeverity: {}, total: 3 };

beforeEach(() => {
  jest.mocked(getJSON).mockReset();
  jest.mocked(getJSON).mockImplementation((_url, data) =>
    Promise.resolve(
      data?.include === 'counts'
        ? {
            rules: [
              { issues: ISSUES, key: 'x:noisy', template: 't:x' },
              { issues: ISSUES, key: 'x:old', template: 't:x' },
            ],
          }
        : {
            period: PERIOD,
            rules: [
              {
                closed: 0,
                introduced: 2,
                key: 'x:noisy',
                timeline: [
                  { closed: 0, date: '2026-10-12', introduced: 2 },
                  { closed: 0, date: '2026-10-13', introduced: 0 },
                ],
              },
            ],
          },
    ),
  );
});

it('merges the issue counts with the timeline of the period, at zero for a rule quiet in it', async () => {
  const result = await getCustomRules({ from: '2026-10-12', organization: 'org-a' });

  expect(result.period).toEqual(PERIOD);
  expect(result.rules.map(({ introduced, issues, key }) => [key, issues.open, introduced])).toEqual(
    [
      ['x:noisy', 3, 2],
      ['x:old', 3, 0],
    ],
  );
  expect(result.rules[1].timeline).toEqual([
    { closed: 0, date: '2026-10-12', introduced: 0 },
    { closed: 0, date: '2026-10-13', introduced: 0 },
  ]);
});

it('counts the issues once for every period, and asks for the timeline of each', async () => {
  await getCustomRules({ from: '2026-10-01', organization: 'org-b' });
  await getCustomRules({ from: '2026-09-01', organization: 'org-b' });

  const includes = jest.mocked(getJSON).mock.calls.map(([, data]) => data?.include);
  expect(includes.filter((include) => include === 'counts')).toHaveLength(1);
  expect(includes.filter((include) => include === 'timeline')).toHaveLength(2);
  expect(getJSON).toHaveBeenCalledWith('/api/analytics/custom_rules', {
    include: 'counts',
    organization: 'org-b',
    project: undefined,
  });
});
