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

const ELLIPSIS = '...';
/** Keep at least this many characters on each side of the ellipsis when the name is long enough. */
const MIN_SIDE = 4;

/** Join project (repo) name with the file path from root. */
export function locationPath(
  path: string | undefined,
  fallback: string,
  project?: string,
): string {
  const file = path ?? fallback;
  return project ? `${project}/${file}` : file;
}

/** Full location label: project/path, with `:L` + line when the line is known. */
export function formatIssueLocation(
  path: string | undefined,
  line: number | undefined,
  fallback: string,
  project?: string,
): string {
  const base = locationPath(path, fallback, project);
  return line !== undefined ? `${base}:L${line}` : base;
}

/** Last path segment (file name), or the whole string when there is no slash. */
export function fileNameOf(path: string): string {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return slash >= 0 ? path.slice(slash + 1) : path;
}

/**
 * Split kept characters end-biased so the file name stays readable (`repo/file....name`).
 * About 1/3 at the start, 2/3 at the end.
 */
function splitKeep(keep: number): { back: number; front: number } {
  const front = Math.max(1, Math.ceil(keep / 3));
  const back = Math.max(1, keep - front);
  return { front, back };
}

/**
 * Shortens `text` with a middle ellipsis so it fits `maxWidth`, keeping the start and (more of) the
 * end readable (`file....name`). When too narrow for both sides, keeps the end (`...name.cls`).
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

  const minKeep = Math.min(text.length, MIN_SIDE * 2);
  const { front: minFront, back: minBack } = splitKeep(minKeep);
  const minCandidate = `${text.slice(0, minFront)}${ellipsis}${text.slice(text.length - minBack)}`;

  if (measure(minCandidate) > maxWidth) {
    let end = text.length;
    while (end > 0) {
      const candidate = `${ellipsis}${text.slice(text.length - end)}`;
      if (measure(candidate) <= maxWidth) {
        return candidate;
      }
      end -= 1;
    }
    return ellipsis;
  }

  let lo = minKeep;
  let hi = text.length;
  let best = minCandidate;
  while (lo <= hi) {
    const keep = Math.floor((lo + hi) / 2);
    const { front, back } = splitKeep(keep);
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
 * Fits a location into a column as `repo/file....name:L12`: repo prefix is kept when possible,
 * the path is middle-trimmed end-biased toward the file name, and `:L` is never dropped.
 */
export function fitIssueLocation(
  path: string,
  line: number | undefined,
  maxWidth: number,
  measure: (value: string) => number,
  project?: string,
): string {
  const suffix = line !== undefined ? `:L${line}` : '';
  const budget = Math.max(0, maxWidth - measure(suffix));

  if (project) {
    const prefix = `${project}/`;
    const prefixWidth = measure(prefix);
    if (prefixWidth < budget) {
      return `${prefix}${middleEllipsis(path, budget - prefixWidth, measure)}${suffix}`;
    }
  }

  return `${middleEllipsis(locationPath(path, path, project), budget, measure)}${suffix}`;
}
