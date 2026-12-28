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
import { area, curveMonotoneX, line } from 'd3-shape';
import * as React from 'react';
import { niceCeiling } from '../../activity';
import { ChartTooltip, Gridlines, Plot, PLOT_HEIGHT, XAxis, YAxis } from './axis';
import Legend from './Legend';

export interface LineSeries {
  color: string;
  dashed?: boolean;
  key: string;
  label: string;
}

export interface LinePoint {
  key: string;
  label: string;
  /** A missing value breaks the line, unless the chart joins the buckets that do have one. */
  values: Record<string, number | undefined>;
}

interface Props {
  /**
   * Join the buckets that have a value, across buckets that have none, instead of breaking the line. Empty buckets
   * stay empty in the tooltip: the line only shows the trend between the buckets that were measured.
   */
  connectGaps?: boolean;
  formatValue: (value: number) => string;
  /** Top of the scale, for a bounded measure such as a percentage; otherwise rounded up from the highest value. */
  max?: number;
  points: LinePoint[];
  series: LineSeries[];
}

/** How close (in buckets, as a share of all) the peak may sit to the latest point before its callout is dropped. */
const CALLOUT_SPACING = 1 / 6;

/** Where a bucket sits across the plot (in %) and where a value sits down it (in px). */
interface Scale {
  x: (index: number) => number;
  y: (value: number) => number;
}

/** The main series' points worth a callout: its latest value, and its peak when it stands apart from it. */
interface Callouts {
  lastIndex: number;
  lastValue?: number;
  peakIndex: number;
  peakValue?: number;
  showPeak: boolean;
}

/**
 * One smooth 2px line per series on a single axis, a gradient wash under the solid ones, the peak and the latest value
 * of the main series called out. A dashed hairline snaps to the hovered bucket, and its tooltip lists every series.
 */
export default function LineTimeline({
  connectGaps = false,
  formatValue,
  max: fixedMax,
  points,
  series,
}: Readonly<Props>) {
  const gradientId = React.useId();
  const [hovered, setHovered] = React.useState<number>();
  const max = fixedMax ?? niceCeiling(Math.max(...allValues(points, series), 0));
  const scale = makeScale(points.length, max);

  // The main series: the first solid one. Its peak and its latest value get a callout.
  const main = series.find(({ dashed }) => !dashed);
  const { lastIndex, lastValue, peakIndex, peakValue, showPeak } = findCallouts(points, main);
  const showCallouts = hovered === undefined && main !== undefined;

  return (
    <div className="sw-flex sw-flex-col sw-gap-4">
      <Legend items={series.map((s) => ({ ...s, shape: s.dashed ? 'dashed-line' : 'line' }))} />
      <div className="sw-flex sw-gap-3">
        <YAxis format={formatValue} max={max} />
        <div className="sw-flex-1 sw-min-w-0">
          <Plot onMouseLeave={() => setHovered(undefined)}>
            <Gridlines max={max} />
            <Lines
              connectGaps={connectGaps}
              gradientId={gradientId}
              points={points}
              scale={scale}
              series={series}
            />
            {hovered !== undefined && <Crosshair style={{ left: `${scale.x(hovered)}%` }} />}
            {showCallouts && showPeak && peakValue !== undefined && (
              <ValueCallout
                color={main.color}
                formatValue={formatValue}
                index={peakIndex}
                key="peak"
                scale={scale}
                value={peakValue}
              />
            )}
            {showCallouts && lastValue !== undefined && (
              <ValueCallout
                color={main.color}
                formatValue={formatValue}
                index={lastIndex}
                key="last"
                scale={scale}
                value={lastValue}
              />
            )}
            {series.flatMap(({ color, key }) =>
              points.map((point, index) =>
                showsDot(points, key, index, hovered, connectGaps) ? (
                  <Dot
                    key={`${key}-${point.key}`}
                    style={{
                      backgroundColor: color,
                      left: `${scale.x(index)}%`,
                      top: scale.y(point.values[key] as number),
                    }}
                  />
                ) : null,
              ),
            )}
            {points.map((point, index) => (
              <Tooltip
                content={
                  <ChartTooltip
                    rows={tooltipRows(point, series, formatValue)}
                    title={point.label}
                  />
                }
                key={point.key}
              >
                <HitSlot
                  aria-label={pointLabel(point, series, formatValue)}
                  onBlur={() => setHovered(undefined)}
                  onFocus={() => setHovered(index)}
                  onMouseEnter={() => setHovered(index)}
                  tabIndex={0}
                />
              </Tooltip>
            ))}
          </Plot>
          <XAxis columns={points} />
        </div>
      </div>
    </div>
  );
}

/** The gradient wash under each solid series, and every series' line, drawn on top. */
function Lines({
  connectGaps,
  gradientId,
  points,
  scale,
  series,
}: Readonly<{
  connectGaps: boolean;
  gradientId: string;
  points: LinePoint[];
  scale: Scale;
  series: LineSeries[];
}>) {
  return (
    <Svg aria-hidden preserveAspectRatio="none" viewBox={`0 0 100 ${PLOT_HEIGHT}`}>
      <defs>
        {series.map(({ color, key }, i) => (
          <linearGradient id={`${gradientId}-${i}`} key={key} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.28 }} />
            <stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} />
          </linearGradient>
        ))}
      </defs>
      {series.map(({ dashed, key }, i) =>
        dashed ? null : (
          <path
            d={areaPath(points, key, scale, connectGaps)}
            fill={`url(#${gradientId}-${i})`}
            key={`area-${key}`}
          />
        ),
      )}
      {series.map(({ color, dashed, key }) => (
        <path
          d={linePath(points, key, scale, connectGaps)}
          fill="none"
          key={key}
          stroke={color}
          strokeDasharray={dashed ? '6 4' : undefined}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={dashed ? 2 : 2.5}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </Svg>
  );
}

/** A called-out point of the main series: a dot, and its value in a bubble above it. */
function ValueCallout({
  color,
  formatValue,
  index,
  scale,
  value,
}: Readonly<{
  color: string;
  formatValue: (value: number) => string;
  index: number;
  scale: Scale;
  value: number;
}>) {
  const left = scale.x(index);
  const top = scale.y(value);
  return (
    <>
      <Dot className="sw-z-normal" style={{ backgroundColor: color, left: `${left}%`, top }} />
      <Callout
        aria-hidden
        style={{
          left: `${left}%`,
          top,
          transform: `translate(${tooltipShift(left)}, calc(-100% - 12px))`,
        }}
      >
        {formatValue(value)}
      </Callout>
    </>
  );
}

/** Every value of every series, to scale the axis on. */
function allValues(points: LinePoint[], series: LineSeries[]) {
  return points.flatMap(({ values }) =>
    series.map(({ key }) => values[key]).filter((v): v is number => v !== undefined),
  );
}

/** Buckets are spread evenly across the plot, each in the middle of its slot; values go up from the bottom. */
function makeScale(count: number, max: number): Scale {
  return {
    x: (index: number) => ((index + 0.5) / count) * 100,
    y: (value: number) => PLOT_HEIGHT - (value / max) * PLOT_HEIGHT,
  };
}

/** A bucket of one series, kept with its place on the axis so a joined line still follows time. */
interface SeriesPoint {
  index: number;
  value: number | undefined;
}

/** The buckets of one series. Joining drops the empty ones, so the line runs from one measured bucket to the next. */
function seriesPoints(points: LinePoint[], key: string, connectGaps: boolean): SeriesPoint[] {
  const plotted = points.map((point, index) => ({ index, value: point.values[key] }));
  return connectGaps ? plotted.filter(({ value }) => value !== undefined) : plotted;
}

/**
 * The line of one series. By default a bucket with no value breaks it; joining draws one line through the buckets
 * that do. Monotone curves never overshoot a bucket's value, so a smooth line still reads true.
 */
function linePath(points: LinePoint[], key: string, { x, y }: Scale, connectGaps: boolean) {
  return (
    line<SeriesPoint>()
      .defined(({ value }) => value !== undefined)
      .x(({ index }) => x(index))
      .y(({ value }) => y(value as number))
      .curve(curveMonotoneX)(seriesPoints(points, key, connectGaps)) ?? ''
  );
}

/** The area under the line of one series, following the same breaks or joins as the line. */
function areaPath(points: LinePoint[], key: string, { x, y }: Scale, connectGaps: boolean) {
  return (
    area<SeriesPoint>()
      .defined(({ value }) => value !== undefined)
      .x(({ index }) => x(index))
      .y0(PLOT_HEIGHT)
      .y1(({ value }) => y(value as number))
      .curve(curveMonotoneX)(seriesPoints(points, key, connectGaps)) ?? ''
  );
}

/** The latest value and the peak of the main series, and whether the peak is far enough from it to be called out. */
function findCallouts(points: LinePoint[], main: LineSeries | undefined): Callouts {
  const mainValues = main ? points.map(({ values }) => values[main.key]) : [];
  const lastIndex = mainValues.map((v) => v !== undefined).lastIndexOf(true);
  const lastValue = lastIndex >= 0 ? mainValues[lastIndex] : undefined;
  const peakIndex = mainValues.reduce<number>(
    (best, value, i) =>
      value !== undefined && (best < 0 || value > (mainValues[best] as number)) ? i : best,
    -1,
  );
  const peakValue = mainValues[peakIndex];
  const showPeak =
    peakIndex >= 0 &&
    Math.abs(peakIndex - lastIndex) > Math.max(1, points.length * CALLOUT_SPACING) &&
    (peakValue as number) > (lastValue ?? 0);
  return { lastIndex, lastValue, peakIndex, peakValue, showPeak };
}

/**
 * A bucket with no neighbour would be an invisible zero-length line: it gets a dot. A joined line only leaves a
 * bucket alone when it is the only one with a value.
 */
function isIsolated(points: LinePoint[], key: string, index: number, connectGaps: boolean) {
  if (points[index].values[key] === undefined) {
    return false;
  }
  if (connectGaps) {
    return points.filter((point) => point.values[key] !== undefined).length === 1;
  }
  return (
    points[index - 1]?.values[key] === undefined && points[index + 1]?.values[key] === undefined
  );
}

/** A series gets a dot on the hovered bucket, and on any isolated one. */
function showsDot(
  points: LinePoint[],
  key: string,
  index: number,
  hovered: number | undefined,
  connectGaps: boolean,
) {
  return (
    points[index].values[key] !== undefined &&
    (hovered === index || isIsolated(points, key, index, connectGaps))
  );
}

/** Keeps a callout inside the plot: right-aligned near the right edge, left-aligned near the left one. */
function tooltipShift(left: number) {
  if (left > 85) {
    return '-100%';
  }
  if (left < 15) {
    return '0';
  }
  return '-50%';
}

/** A missing value reads as a dash. */
function formatOrDash(value: number | undefined, formatValue: (value: number) => string) {
  return value === undefined ? '-' : formatValue(value);
}

/** One tooltip row per series, for a bucket. */
function tooltipRows(
  point: LinePoint,
  series: LineSeries[],
  formatValue: (value: number) => string,
) {
  return series.map(({ color, dashed, key, label }) => ({
    color,
    dashed,
    key,
    label,
    value: formatOrDash(point.values[key], formatValue),
  }));
}

/** What a screen reader announces for a bucket: its label, then each series and its value. */
function pointLabel(
  point: LinePoint,
  series: LineSeries[],
  formatValue: (value: number) => string,
) {
  return `${point.label}: ${series
    .map(({ key, label }) => `${label} ${formatOrDash(point.values[key], formatValue)}`)
    .join(', ')}`;
}

const Svg = styled.svg`
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
`;

const HitSlot = styled.span`
  position: relative;
  flex: 1;
  min-width: 0;
  height: 100%;
  outline: none;

  &:focus-visible {
    box-shadow: inset 0 0 0 2px var(--echoes-color-focus-default);
    border-radius: 4px;
  }
`;

const Crosshair = styled.span`
  position: absolute;
  top: 0;
  bottom: 0;
  width: 0;
  border-left: 1px dashed var(--echoes-color-border-bold);
  pointer-events: none;
`;

const Dot = styled.span`
  position: absolute;
  width: 12px;
  height: 12px;
  margin: -6px 0 0 -6px;
  border: 2px solid var(--echoes-color-background-default);
  border-radius: 50%;
  box-shadow: 0 1px 3px rgb(0 0 0 / 25%);
  pointer-events: none;
`;

/** The value bubble over a called-out point, with a small pointer down to it. */
const Callout = styled.span`
  position: absolute;
  padding: 2px 8px;
  border-radius: 6px;
  background-color: var(--echoes-color-background-default);
  box-shadow: 0 2px 8px rgb(0 0 0 / 15%);
  color: var(--echoes-color-text-bold);
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1.25rem;
  white-space: nowrap;
  pointer-events: none;
`;
