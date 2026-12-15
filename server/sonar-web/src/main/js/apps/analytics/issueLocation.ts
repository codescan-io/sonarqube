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

const ELLIPSIS = '.....';

/** Full location label: path, with `:L` + line when the line is known. */
export function formatIssueLocation(
  path: string | undefined,
  line: number | undefined,
  fallback: string,
): string {
  const base = path ?? fallback;
  return line !== undefined ? `${base}:L${line}` : base;
}

/**
 * Shortens `text` with a middle ellipsis so it fits `maxWidth`, keeping the start and end. `measure` and `maxWidth`
 * use the same unit (typically CSS pixels).
 */
export function middleEllipsis(
  text: string,
  maxWidth: number,
  measure: (value: string) => number,
  ellipsis = ELLIPSIS,
): string {
  if (maxWidth <= 0 || measure(text) <= maxWidth) {
    return text;
  }
  if (measure(ellipsis) >= maxWidth) {
    return ellipsis;
  }
  let lo = 0;
  let hi = text.length;
  let best = ellipsis;
  while (lo <= hi) {
    const keep = Math.floor((lo + hi) / 2);
    if (keep <= 0) {
      hi = keep - 1;
      continue;
    }
    const front = Math.ceil(keep / 2);
    const back = Math.floor(keep / 2);
    const candidate = `${text.slice(0, front)}${ellipsis}${text.slice(text.length - back)}`;
    if (measure(candidate) <= maxWidth) {
      best = candidate;
      lo = keep + 1;
    } else {
      hi = keep - 1;
    }
  }
  return best;
}

/**
 * Fits a location into a column: the line suffix stays intact; only the path is middle-trimmed to the remaining width.
 */
export function fitIssueLocation(
  path: string,
  line: number | undefined,
  maxWidth: number,
  measure: (value: string) => number,
): string {
  const suffix = line !== undefined ? `:L${line}` : '';
  const budget = maxWidth - measure(suffix);
  return `${middleEllipsis(path, budget, measure)}${suffix}`;
}
