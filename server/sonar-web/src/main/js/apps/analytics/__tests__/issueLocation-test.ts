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

import { fitIssueLocation, formatIssueLocation, middleEllipsis } from '../issueLocation';

const byChar = (value: string) => value.length;

it('formats a path with an optional line', () => {
  expect(formatIssueLocation('a/b.js', 12, 'I1')).toBe('a/b.js:L12');
  expect(formatIssueLocation('a/b.js', undefined, 'I1')).toBe('a/b.js');
  expect(formatIssueLocation(undefined, 3, 'I1')).toBe('I1:L3');
});

it('keeps short text intact', () => {
  expect(middleEllipsis('short.js', 20, byChar)).toBe('short.js');
});

it('trims the middle of a long path', () => {
  const path = 'codeql-doc-test-data/15-untrusted-data-to-external-api.js';
  const trimmed = middleEllipsis(path, 24, byChar);
  expect(trimmed).toContain('.....');
  expect(trimmed.startsWith('codeql')).toBe(true);
  expect(trimmed.endsWith('api.js')).toBe(true);
  expect(trimmed.length).toBeLessThanOrEqual(24);
});

it('keeps the line suffix when fitting a location into a column', () => {
  const path = 'codeql-doc-test-data/15-untrusted-data-to-external-api.js';
  const fitted = fitIssueLocation(path, 42, 28, byChar);
  expect(fitted.endsWith(':L42')).toBe(true);
  expect(fitted).toContain('.....');
  expect(fitted.length).toBeLessThanOrEqual(28);
});
