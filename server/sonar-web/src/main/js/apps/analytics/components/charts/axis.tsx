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

import styled from '@emotion/styled';
import { Text, TextSize } from '@sonarsource/echoes-react';
import { TRACK_COLOR } from './colors';

/*
 * The frame the time charts share: a value axis with whole-number ticks, recessive dashed gridlines, a time axis that
 * labels as many buckets as fit, and the tooltip that lists every series of a bucket.
 */

export const PLOT_HEIGHT = 220;

/** Most time labels the axis prints, so they never collide on a narrow card. */
const MAX_TIME_LABELS = 6;

/**
 * Evenly spaced ticks from the top of the scale down to zero, as many as divide the scale into whole steps (the scale
 * comes from niceCeiling, so 4 or 5 nearly always do).
 */
export function tickValues(max: number, forcedIntervals?: number) {
  const intervals = forcedIntervals ?? [4, 5, 2].find((n) => Number.isInteger(max / n)) ?? 1;
  return Array.from({ length: intervals + 1 }, (_, i) => (max * (intervals - i)) / intervals);
}

/**
 * The value labels, top to bottom, each centred on its gridline. A second axis on the right passes the number of
 * intervals of the main one, so that its labels sit on the same gridlines.
 */
export function YAxis({
  format,
  intervals,
  max,
  side = 'left',
}: Readonly<{
  format: (v: number) => string;
  intervals?: number;
  max: number;
  side?: 'left' | 'right';
}>) {
  return (
    <YLabels aria-hidden style={side === 'right' ? { alignItems: 'flex-start' } : undefined}>
      {tickValues(max, intervals).map((value) => (
        <Text className="sw-whitespace-nowrap" isSubdued key={value} size={TextSize.Small}>
          {value === 0 ? '0' : format(value)}
        </Text>
      ))}
    </YLabels>
  );
}

/** One dashed line per tick; the baseline is solid, since every bar and area stands on it. */
export function Gridlines({ max }: Readonly<{ max: number }>) {
  const ticks = tickValues(max);
  return (
    <>
      {ticks.map((value, i) => (
        <Gridline
          className={i === ticks.length - 1 ? 'baseline' : undefined}
          key={value}
          style={{ top: `${(1 - value / max) * 100}%` }}
        />
      ))}
    </>
  );
}

/** Labels every few buckets, always the last one, and never one that would crowd it. */
export function XAxis({ columns }: Readonly<{ columns: Array<{ key: string; label: string }> }>) {
  if (columns.length === 0) {
    return null;
  }
  const last = columns.length - 1;
  const step = Math.max(1, Math.ceil(columns.length / MAX_TIME_LABELS));
  const shown = (index: number) =>
    index === last || (index % step === 0 && last - index >= Math.ceil(step / 2));
  return (
    <div aria-hidden className="sw-flex sw-mt-2">
      {columns.map((column, index) => (
        <span className="sw-flex-1 sw-min-w-0 sw-flex sw-justify-center" key={column.key}>
          {shown(index) && (
            <Text className="sw-whitespace-nowrap" isSubdued size={TextSize.Small}>
              {column.label}
            </Text>
          )}
        </span>
      ))}
    </div>
  );
}

export interface TooltipRow {
  color: string;
  dashed?: boolean;
  key: string;
  label: string;
  value: string;
}

/** A bucket's tooltip: its date, then one swatch, value and name per series, then the total when there is one. */
export function ChartTooltip({
  rows,
  title,
  total,
}: Readonly<{ rows: TooltipRow[]; title: string; total?: { label: string; value: string } }>) {
  return (
    <span className="sw-flex sw-flex-col sw-gap-1 sw-py-1">
      <span className="sw-typo-semibold">{title}</span>
      {rows.map(({ color, dashed, key, label, value }) => (
        <span className="sw-flex sw-items-center sw-gap-2" key={key}>
          <Swatch
            style={{
              borderColor: color,
              borderStyle: dashed ? 'dashed' : 'solid',
              backgroundColor: dashed ? 'transparent' : color,
            }}
          />
          <span className="sw-flex-1">{label}</span>
          <strong className="sw-ml-4">{value}</strong>
        </span>
      ))}
      {total && (
        <span
          className="sw-flex sw-justify-between sw-gap-4 sw-pt-1 sw-mt-1"
          style={{ borderTop: '1px solid currentColor' }}
        >
          <span>{total.label}</span>
          <strong>{total.value}</strong>
        </span>
      )}
    </span>
  );
}

export const Plot = styled.div`
  position: relative;
  display: flex;
  height: ${PLOT_HEIGHT}px;
`;

const YLabels = styled.div`
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: flex-end;
  height: ${PLOT_HEIGHT + 16}px;
  margin-top: -8px;
  min-width: 36px;
`;

const Gridline = styled.span`
  position: absolute;
  left: 0;
  right: 0;
  height: 0;
  border-top: 1px dashed ${TRACK_COLOR};
  pointer-events: none;

  &.baseline {
    border-top: 1px solid var(--echoes-color-border-weak);
  }
`;

const Swatch = styled.span`
  display: inline-block;
  flex-shrink: 0;
  width: 10px;
  height: 10px;
  border-width: 2px;
  border-radius: 50%;
`;
