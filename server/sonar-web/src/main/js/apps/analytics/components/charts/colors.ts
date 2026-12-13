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

import { AnalyticsIssueType } from '../../utils';

/*
 * Categorical slots 1-3 of the validated reference palette (blue, orange, aqua). They pass
 * every colour-vision check on the white page surface for all pairs; aqua is under 3:1
 * contrast, so every chart using them also prints its values and a legend.
 */
export const ISSUE_TYPE_COLORS: Record<AnalyticsIssueType, string> = {
  BUG: '#2a78d6',
  CODE_SMELL: '#eb6834',
  VULNERABILITY: '#1baf7a',
};

/*
 * How issues got resolved, stacked in this order. Slots 1-4 of the reference palette pass the adjacent-pair checks
 * in this order; aqua and yellow are under 3:1 contrast, so the chart always ships with a totals list.
 */
export const RESOLUTION_COLORS = {
  fixed: '#2a78d6',
  accepted: '#eb6834',
  falsePositive: '#1baf7a',
  removed: '#eda100',
};

/** Security hotspots next to the three issue types: slot 4 of the reference palette (yellow, under 3:1, values printed). */
export const HOTSPOT_COLOR = '#eda100';

/*
 * Severities from most to least severe: the status reds and ambers for the two that block a release, then the
 * reference blue and the neutral grey. Charts using them always carry a legend and printed values.
 */
export const SEVERITY_COLORS: Record<string, string> = {
  BLOCKER: 'var(--echoes-color-icon-danger)',
  CRITICAL: '#eb6834',
  MAJOR: 'var(--echoes-color-icon-warning)',
  MINOR: '#2a78d6',
  INFO: 'var(--echoes-color-icon-disabled)',
};

/** Security impact severities, most severe first, in the same colours as the legacy severities they replace. */
export const SECURITY_SEVERITY_COLORS: Record<string, string> = {
  BLOCKER: SEVERITY_COLORS.BLOCKER,
  HIGH: SEVERITY_COLORS.CRITICAL,
  MEDIUM: SEVERITY_COLORS.MAJOR,
  LOW: SEVERITY_COLORS.MINOR,
  INFO: SEVERITY_COLORS.INFO,
};

// Magnitude-only bars (one series) use the product accent, so they never read as an issue type.
export const MAGNITUDE_COLOR = 'var(--echoes-color-background-accent-default)';

export const STATUS_COLORS = {
  success: 'var(--echoes-color-icon-success)',
  danger: 'var(--echoes-color-icon-danger)',
  warning: 'var(--echoes-color-icon-warning)',
  info: 'var(--echoes-color-icon-info)',
  neutral: 'var(--echoes-color-icon-disabled)',
};

export const TRACK_COLOR = 'var(--echoes-color-border-weaker)';

/** A light wash of a colour for backgrounds (icon badges, heatmap cells). */
export function tint(color: string, percent: number) {
  return `color-mix(in srgb, ${color} ${percent}%, white)`;
}
