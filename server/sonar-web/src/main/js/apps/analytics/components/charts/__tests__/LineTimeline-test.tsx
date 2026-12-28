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

import { renderComponent } from '../../../../../helpers/testReactTestingUtils';
import LineTimeline, { LinePoint } from '../LineTimeline';

const series = [{ color: '#06c', key: 'time', label: 'Average time to fix' }];

const gapped: LinePoint[] = [
  { key: 'a', label: 'Sep 1', values: { time: 4 } },
  { key: 'b', label: 'Sep 2', values: { time: undefined } },
  { key: 'c', label: 'Sep 3', values: { time: 8 } },
  { key: 'd', label: 'Sep 4', values: { time: undefined } },
  { key: 'e', label: 'Sep 5', values: { time: 6 } },
];

function strokePath(container: HTMLElement) {
  return container.querySelector('path[fill="none"]')?.getAttribute('d') ?? '';
}

function moves(path: string) {
  return path.match(/M/g)?.length ?? 0;
}

it('breaks the line where a bucket has no value', () => {
  const { container } = renderComponent(
    <LineTimeline formatValue={(value) => `${value} days`} points={gapped} series={series} />,
  );

  // one short run per measured bucket that has a neighbour, plus a dot where a bucket stands alone
  expect(moves(strokePath(container))).toBeGreaterThan(1);
});

it('joins the measured buckets into one line when asked to bridge the gaps', () => {
  const { container } = renderComponent(
    <LineTimeline
      connectGaps
      formatValue={(value) => `${value} days`}
      points={gapped}
      series={series}
    />,
  );

  expect(moves(strokePath(container))).toBe(1);
  expect(strokePath(container).length).toBeGreaterThan(0);
});
