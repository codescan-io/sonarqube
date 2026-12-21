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

/** Severities of a security impact, most severe first. Same order as the server SLA. */
export const SLA_SEVERITIES = ['BLOCKER', 'HIGH', 'MEDIUM', 'LOW', 'INFO'] as const;

/**
 * Days to fix an open security-impact issue of each severity: same defaults as
 * SecurityRemediationAggregator on the server. Unknown severities use 365 days.
 */
export const SECURITY_REMEDIATION_SLA_DAYS: Readonly<Record<string, number>> = {
  BLOCKER: 30,
  HIGH: 30,
  MEDIUM: 90,
  LOW: 180,
  INFO: 365,
};

/** One organization's SLA, kept in the browser. The key is the organization key. */
const STORAGE_PREFIX = 'analytics.slaDays.';

export function slaStorageKey(organization: string) {
  return `${STORAGE_PREFIX}${organization}`;
}

function browserStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** The SLA saved for an organization, or none when nothing valid is stored. */
export function readStoredSlaDays(organization: string): Record<string, number> | undefined {
  const storage = browserStorage();
  if (storage === undefined) {
    return undefined;
  }
  try {
    const raw = storage.getItem(slaStorageKey(organization));
    if (raw === null) {
      return undefined;
    }
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined;
    }
    const days: Record<string, number> = {};
    SLA_SEVERITIES.forEach((severity) => {
      const value = (parsed as Record<string, unknown>)[severity];
      if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
        days[severity] = value;
      }
    });
    return Object.keys(days).length === 0 ? undefined : days;
  } catch {
    return undefined;
  }
}

/** Remembers the SLA of an organization. The next remediation read uses it. */
export function writeStoredSlaDays(organization: string, days: Record<string, number>) {
  browserStorage()?.setItem(slaStorageKey(organization), JSON.stringify(days));
}

/**
 * The `slaDays` request parameter: `BLOCKER:30,HIGH:30,...`. Severities left out keep the defaults, so a partial
 * map still names every severity the server knows.
 */
export function formatSlaDaysParam(days: Record<string, number>) {
  const merged = { ...SECURITY_REMEDIATION_SLA_DAYS, ...days };
  return Object.entries(merged)
    .map(([severity, value]) => `${severity}:${value}`)
    .join(',');
}
