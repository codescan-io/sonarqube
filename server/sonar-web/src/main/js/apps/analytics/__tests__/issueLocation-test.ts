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

import { fileNameOf, fitIssueLocation, formatIssueLocation, middleEllipsis } from '../issueLocation';

const byChar = (value: string) => value.length;

it('formats a path with an optional line and project', () => {
  expect(formatIssueLocation('a/b.js', 12, 'I1')).toBe('a/b.js:L12');
  expect(formatIssueLocation('a/b.js', undefined, 'I1')).toBe('a/b.js');
  expect(formatIssueLocation(undefined, 3, 'I1')).toBe('I1:L3');
  expect(formatIssueLocation('a/b.js', 12, 'I1', 'Payments')).toBe('Payments/a/b.js:L12');
});

it('keeps short text intact', () => {
  expect(middleEllipsis('short.js', 20, byChar)).toBe('short.js');
});

it('trims the middle end-biased toward the file name', () => {
  const name = '15-untrusted-data-to-external-api.js';
  const trimmed = middleEllipsis(name, 24, byChar);
  expect(trimmed).toContain('...');
  expect(trimmed.startsWith('15')).toBe(true);
  expect(trimmed.endsWith('api.js')).toBe(true);
  expect(trimmed.length).toBeLessThanOrEqual(24);
  // More kept at the end than the start (file....name).
  const [start, end] = trimmed.split('...');
  expect(end.length).toBeGreaterThanOrEqual(start.length);
});

it('keeps both sides when the column is narrow', () => {
  const name = 'AgentforceChatController.cls';
  const trimmed = middleEllipsis(name, 12, byChar);
  expect(trimmed).toContain('...');
  expect(trimmed.endsWith('cls')).toBe(true);
  expect(trimmed.length).toBeLessThanOrEqual(12);
});

it('falls back to the file name end when extremely narrow', () => {
  const name = 'AgentforceChatController.cls';
  const trimmed = middleEllipsis(name, 8, byChar);
  expect(trimmed).toMatch(/^\.\.\./);
  expect(trimmed).toContain('cls');
  expect(trimmed).not.toBe('...');
});

it('fits repo/file....name:L42 and never drops the line', () => {
  const path = 'CSN-186-new-test-data/02-something.cls';
  expect(fileNameOf(path)).toBe('02-something.cls');
  const fitted = fitIssueLocation(path, 10, 42, byChar, 'sampleOne');
  expect(fitted.startsWith('sampleOne/')).toBe(true);
  expect(fitted.endsWith(':L10')).toBe(true);
  expect(fitted).toContain('...');
  expect(fitted).toMatch(/\.cls:L10$/);
  expect(fitted.length).toBeLessThanOrEqual(42);
  expect(fitted).not.toMatch(/^\.+:L\d+$/);
  expect(fitted).not.toMatch(/\.\.\.$/);
});
