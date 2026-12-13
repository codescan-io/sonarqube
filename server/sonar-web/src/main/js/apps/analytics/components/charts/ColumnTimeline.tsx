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
import { Tooltip } from '@sonarsource/echoes-react';
import classNames from 'classnames';
import { curveMonotoneX, line } from 'd3-shape';
import * as React from 'react';
import { formatMeasure } from '~sonar-aligned/helpers/measures';
import { MetricType } from '~sonar-aligned/types/metrics';
import { translate } from '../../../../helpers/l10n';
import { niceCeiling } from '../../activity';
import { ChartTooltip, Gridlines, Plot, PLOT_HEIGHT, tickValues, XAxis, YAxis } from './axis';
import Legend from './Legend';

export interface TimelineSeries {
  color: string;
  key: string;
  label: string;
}

export interface TimelineColumn {
  key: string;
  label: string;
  values: Record<string, number>;
}

/** A measure on its own scale drawn as a line over the columns, against a second axis on the right. */
export interface ColumnOverlay {
  color: string;
  format: (value: number) => string;
  label: string;
  /** Top of the right axis, e.g. 100 for a percentage. */
  max: number;
  /** One per column, in the same order; a missing value breaks the line. */
  values: Array<number | undefined>;
}

interface Props {
  columns: TimelineColumn[];
  overlay?: ColumnOverlay;
  /** Stacked bottom to top in this order. */
  series: TimelineSeries[];
}

/**
 * One stacked column per time bucket, all scaled to a rounded maximum, with the latest total printed over its column.
 * Each column's whole slot is its hover target: the others fade back and the tooltip lists every series and the total.
 */
export default function ColumnTimeline({ columns, overlay, series }: Readonly<Props>) {
  const [hovered, setHovered] = React.useState<string>();
  const max = niceCeiling(Math.max(...columns.map((column) => totalOf(column, series)), 0));
  const lastKey = columns[columns.length - 1]?.key;
  const intervals = tickValues(max).length - 1;

  return (
    <div className="sw-flex sw-flex-col sw-gap-4">
      <Legend items={legendItems(series, overlay)} />
      <div className="sw-flex sw-gap-3">
        <YAxis format={short} max={max} />
        <div className="sw-flex-1 sw-min-w-0">
          <Plot onMouseLeave={() => setHovered(undefined)} style={{ gap: 2 }}>
            <Gridlines max={max} />
            {columns.map((column, index) => {
              const total = totalOf(column, series);
              return (
                <Tooltip
                  content={
                    <ChartTooltip
                      rows={tooltipRows(column, index, series, overlay)}
                      title={column.label}
                      total={
                        series.length > 1
                          ? { label: translate('total'), value: integer(total) }
                          : undefined
                      }
                    />
                  }
                  key={column.key}
                >
                  <Slot
                    aria-label={`${column.label}: ${integer(total)}`}
                    className={classNames({
                      faded: hovered !== undefined && hovered !== column.key,
                    })}
                    onBlur={() => setHovered(undefined)}
                    onFocus={() => setHovered(column.key)}
                    onMouseEnter={() => setHovered(column.key)}
                    tabIndex={0}
                  >
                    <ColumnStack
                      column={column}
                      labeled={hovered === undefined && column.key === lastKey && total > 0}
                      max={max}
                      series={series}
                      total={total}
                    />
                  </Slot>
                </Tooltip>
              );
            })}
            {overlay && <OverlayLine columns={columns} hovered={hovered} overlay={overlay} />}
          </Plot>
          <XAxis columns={columns} />
        </div>
        {overlay && (
          <YAxis format={overlay.format} intervals={intervals} max={overlay.max} side="right" />
        )}
      </div>
    </div>
  );
}

/** One column: its series stacked bottom to top, and its total printed over it when labeled. */
function ColumnStack({
  column,
  labeled,
  max,
  series,
  total,
}: Readonly<{
  column: TimelineColumn;
  labeled: boolean;
  max: number;
  series: TimelineSeries[];
  total: number;
}>) {
  return (
    <Column style={{ height: `${(total / max) * 100}%` }}>
      {labeled && <TopLabel aria-hidden>{short(total)}</TopLabel>}
      {[...series]
        .reverse()
        .map(({ color, key }) =>
          (column.values[key] ?? 0) > 0 ? (
            <span key={key} style={{ backgroundColor: color, flexGrow: column.values[key] }} />
          ) : null,
        )}
    </Column>
  );
}

/** The overlay measure as a line over the columns, with a dot on each value; the hovered column's dot grows. */
function OverlayLine({
  columns,
  hovered,
  overlay,
}: Readonly<{ columns: TimelineColumn[]; hovered?: string; overlay: ColumnOverlay }>) {
  const x = (index: number) => columnCenter(index, columns.length);
  return (
    <>
      <OverlaySvg aria-hidden preserveAspectRatio="none" viewBox={`0 0 100 ${PLOT_HEIGHT}`}>
        <path
          d={overlayPath(overlay, x)}
          fill="none"
          stroke={overlay.color}
          strokeLinecap="round"
          strokeWidth={2.5}
          vectorEffect="non-scaling-stroke"
        />
      </OverlaySvg>
      {columns.map((column, i) => {
        const value = overlay.values[i];
        return value === undefined ? null : (
          <OverlayDot
            aria-hidden
            className={classNames({ active: column.key === hovered })}
            key={column.key}
            style={{
              backgroundColor: overlay.color,
              left: `${x(i)}%`,
              top: overlayY(overlay, value),
            }}
          />
        );
      })}
    </>
  );
}

/** The sum of every series in a column. */
function totalOf(column: TimelineColumn, series: TimelineSeries[]) {
  return series.reduce((sum, { key }) => sum + (column.values[key] ?? 0), 0);
}

function short(value: number) {
  return formatMeasure(value, MetricType.ShortInteger);
}

function integer(value: number) {
  return formatMeasure(value, MetricType.Integer);
}

/** Columns are spread evenly across the plot (in %), each value in the middle of its slot. */
function columnCenter(index: number, count: number) {
  return ((index + 0.5) / count) * 100;
}

/** Where an overlay value sits down the plot, on the right axis; values above its top are capped. */
function overlayY(overlay: ColumnOverlay, value: number) {
  return PLOT_HEIGHT - (Math.min(value, overlay.max) / overlay.max) * PLOT_HEIGHT;
}

/** The overlay line, broken where a column has no value. */
function overlayPath(overlay: ColumnOverlay, x: (index: number) => number) {
  return (
    line<number | undefined>()
      .defined((value) => value !== undefined)
      .x((_, i) => x(i))
      .y((value) => overlayY(overlay, value as number))
      .curve(curveMonotoneX)(overlay.values) ?? ''
  );
}

/** Every series, then the overlay, marked as read on the right axis. */
function legendItems(series: TimelineSeries[], overlay?: ColumnOverlay) {
  if (!overlay) {
    return series;
  }
  return [
    ...series,
    {
      color: overlay.color,
      key: 'overlay',
      label: `${overlay.label} (${translate('analytics.chart.right_axis')})`,
      shape: 'line' as const,
    },
  ];
}

/** The overlay value of a column first, when there is one, then each series from the top of the stack down. */
function tooltipRows(
  column: TimelineColumn,
  index: number,
  series: TimelineSeries[],
  overlay?: ColumnOverlay,
) {
  const overlayValue = overlay?.values[index];
  const overlayRows =
    overlay && overlayValue !== undefined
      ? [
          {
            color: overlay.color,
            key: 'overlay',
            label: overlay.label,
            value: overlay.format(overlayValue),
          },
        ]
      : [];
  return [
    ...overlayRows,
    ...[...series].reverse().map(({ color, key, label }) => ({
      color,
      key,
      label,
      value: integer(column.values[key] ?? 0),
    })),
  ];
}

const Slot = styled.span`
  position: relative;
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: flex-end;
  justify-content: center;
  height: 100%;
  outline: none;
  transition: opacity 0.2s;

  &.faded {
    opacity: 0.45;
  }

  &:focus-visible {
    box-shadow: inset 0 0 0 2px var(--echoes-color-focus-default);
    border-radius: 4px;
  }
`;

const Column = styled.span`
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 70%;
  max-width: 36px;
  transition: height 0.4s ease;

  & > span:not([aria-hidden]) {
    display: block;
    min-height: 2px;
  }

  /* Only the top of the stack is rounded: the columns stand on the baseline. */
  & > span:not([aria-hidden]):first-of-type,
  & > [aria-hidden] + span {
    border-radius: 6px 6px 0 0;
  }
`;

/* The line and its dots sit over the columns but never take the hover from them. */
const OverlaySvg = styled.svg`
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
`;

const OverlayDot = styled.span`
  position: absolute;
  width: 8px;
  height: 8px;
  border: 2px solid var(--echoes-color-background-default, #fff);
  border-radius: 50%;
  transform: translate(-50%, -50%);
  pointer-events: none;
  transition:
    width 0.15s,
    height 0.15s;

  &.active {
    width: 12px;
    height: 12px;
  }
`;

const TopLabel = styled.span`
  position: absolute;
  bottom: calc(100% + 4px);
  left: 50%;
  transform: translateX(-50%);
  color: var(--echoes-color-text-bold);
  font-size: 0.75rem;
  font-weight: 600;
  white-space: nowrap;
`;
