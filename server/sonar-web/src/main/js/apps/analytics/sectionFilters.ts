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

import { get, save } from '../../helpers/storage';

/** One Analytics section. Each has its own storage key, so a change in one cannot overwrite another. */
export const SECTION_FILTERS = {
  audit: 'audit',
  exceptions: 'exceptions',
  findings: 'findings',
  projects: 'projects',
} as const;

/** `analytics.filters.exceptions`, and the same for the other sections. */
export function sectionFilterKey(sectionKey: string) {
  return `analytics.filters.${sectionKey}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Filters last chosen on one section. Missing or corrupt storage returns `defaults`.
 * Callers still check values they persist, such as a status or a date.
 */
export function getSectionFilters<T extends object>(sectionKey: string, defaults: T): T {
  const raw = get(sectionFilterKey(sectionKey));
  if (raw === null || raw === '') {
    return defaults;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return defaults;
    }
    return { ...defaults, ...parsed } as T;
  } catch {
    return defaults;
  }
}

/** Remembers `filters` for one section only. */
export function setSectionFilters<T extends object>(sectionKey: string, filters: T): void {
  save(sectionFilterKey(sectionKey), JSON.stringify(filters));
}
