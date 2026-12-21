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

import { get } from '../../../helpers/storage';
import { getSectionFilters, sectionFilterKey, setSectionFilters } from '../sectionFilters';

beforeEach(() => {
  window.localStorage.clear();
});

it('stores each section under its own key', () => {
  setSectionFilters('exceptions', { statuses: 'ACCEPTED' });
  setSectionFilters('audit', { category: 'STATUS', user: 'alice' });

  expect(getSectionFilters('exceptions', { statuses: 'ALL' })).toEqual({ statuses: 'ACCEPTED' });
  expect(getSectionFilters('audit', { category: null, user: null })).toEqual({
    category: 'STATUS',
    user: 'alice',
  });
  expect(get(sectionFilterKey('exceptions'))).toBe(JSON.stringify({ statuses: 'ACCEPTED' }));
  expect(get(sectionFilterKey('audit'))).not.toContain('ACCEPTED');
  expect(get(sectionFilterKey('findings'))).toBeNull();
});

it('returns defaults when nothing is stored or the value is corrupt', () => {
  expect(getSectionFilters('findings', { mode: 'severity' })).toEqual({ mode: 'severity' });

  window.localStorage.setItem(sectionFilterKey('findings'), '{');
  expect(getSectionFilters('findings', { mode: 'severity' })).toEqual({ mode: 'severity' });

  window.localStorage.setItem(sectionFilterKey('findings'), 'null');
  expect(getSectionFilters('findings', { mode: 'severity' })).toEqual({ mode: 'severity' });

  window.localStorage.setItem(sectionFilterKey('projects'), JSON.stringify(['nope']));
  expect(getSectionFilters('projects', { projectKey: null })).toEqual({ projectKey: null });
});
