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

import { area, curveMonotoneX, line } from 'd3-shape';
import * as React from 'react';

interface Props {
  /** The tile's accent: the line, its wash and the latest point. */
  color: string;
  /** Join the values that exist, across missing ones, instead of breaking the line. */
  connectGaps?: boolean;
  height?: number;
  /** Missing values break the line, unless the sparkline joins the values that exist. */
  values: Array<number | undefined>;
  width?: number;
}

/**
 * A word-sized trend for a stat tile: a smooth line in the tile's accent over a fading wash, the latest value marked.
 * Decorative: the tile states the value and its change in text.
 */
export default function Sparkline({
  color,
  connectGaps = false,
  height = 36,
  values,
  width = 96,
}: Readonly<Props>) {
  const gradientId = React.useId();
  const defined = values.filter((v): v is number => v !== undefined);
  if (defined.length < 2) {
    return null;
  }
  const min = Math.min(...defined);
  const max = Math.max(...defined);
  const span = max - min || 1;
  const pad = 4;
  const x = (i: number) => pad + (i / (values.length - 1)) * (width - 2 * pad);
  const y = (v: number) => height - pad - ((v - min) / span) * (height - 2 * pad);
  const plotted = values
    .map((value, index) => ({ index, value }))
    .filter(({ value }) => !connectGaps || value !== undefined);
  const isDefined = ({ value }: { value: number | undefined }) => value !== undefined;

  const linePath =
    line<{ index: number; value: number | undefined }>()
      .defined(isDefined)
      .x(({ index }) => x(index))
      .y(({ value }) => y(value as number))
      .curve(curveMonotoneX)(plotted) ?? '';
  const areaPath =
    area<{ index: number; value: number | undefined }>()
      .defined(isDefined)
      .x(({ index }) => x(index))
      .y0(height)
      .y1(({ value }) => y(value as number))
      .curve(curveMonotoneX)(plotted) ?? '';
  const lastIndex = values.map((value) => value !== undefined).lastIndexOf(true);
  const last = values[lastIndex] as number;

  return (
    <svg
      aria-hidden
      data-testid="sparkline"
      className="sw-shrink-0"
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.3 }} />
          <stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradientId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={color}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
      />
      <circle
        cx={x(lastIndex)}
        cy={y(last)}
        fill={color}
        r={4}
        stroke="var(--echoes-color-background-default)"
        strokeWidth={2}
      />
    </svg>
  );
}
