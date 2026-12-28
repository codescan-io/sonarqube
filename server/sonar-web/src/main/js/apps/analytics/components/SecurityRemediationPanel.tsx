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

import {
  Button,
  ButtonVariety,
  IconCheckCircle,
  IconClock,
  IconEdit,
  IconSecurityFinding,
  IconWarning,
  LinkStandalone,
  Text,
} from '@sonarsource/echoes-react';
import { format } from 'date-fns';
import * as React from 'react';
import { ContentCell, InputField, Modal, Table, TableRow } from '~design-system';
import { formatMeasure } from '~sonar-aligned/helpers/measures';
import { MetricType } from '~sonar-aligned/types/metrics';
import { SecurityRemediation } from '../../../api/analytics';
import {
  SECURITY_REMEDIATION_SLA_DAYS,
  SLA_SEVERITIES,
  writeStoredSlaDays,
} from '../../../api/securitySla';
import DateFormatter from '../../../components/intl/DateFormatter';
import { parseDate } from '../../../helpers/dates';
import { hasMessage, translate, translateWithParameters } from '../../../helpers/l10n';
import { formatChange, getChange } from '../activity';
import { formatDays } from '../brief';
import { share } from '../health';
import { useScopedIssuesUrl } from '../projectScope';
import { useIsReport } from '../report';
import ChartCard from './charts/ChartCard';
import { STATUS_COLORS, tint } from './charts/colors';
import { toDelta } from './charts/Delta';
import LineTimeline from './charts/LineTimeline';
import StatTile, { InfoText } from './StatTile';

interface Props {
  data: SecurityRemediation;
  /** Writes the SLA, then reloads remediation with those days. */
  onSlaSave: (slaDays: Record<string, number>) => Promise<void>;
  organization: string;
  weekly: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const COLUMNS = ['16%', '10%', '10%', '16%', '14%', '10%', '12%', '12%'];
/** Message key of a number of days, shared by the SLA column, the trend chart and the SLA list. */
const DAYS_KEY = 'analytics.brief.days';

/** A duration the server sent, or none when nothing was fixed (the field is missing or null). */
function present(ms: number | null | undefined) {
  return ms == null ? undefined : ms;
}

/** A duration in days, for the trend lines; none when there is no duration. */
function toDays(ms: number | null | undefined) {
  const value = present(ms);
  return value === undefined ? undefined : value / DAY_MS;
}

/** Quiet placeholder when a figure has no value; keeps StatTile number styling for real counts. */
function UnavailableValue() {
  return (
    <Text
      as="span"
      isSubdued
      style={{ fontSize: '0.875rem', fontWeight: 400, lineHeight: 1.25 }}
    >
      {hasMessage('analytics.security.unavailable')
        ? translate('analytics.security.unavailable')
        : 'unavailable'}
    </Text>
  );
}

/** A duration in days, or unavailable when nothing was fixed. */
function daysOrUnavailable(ms: number | null | undefined) {
  const value = present(ms);
  return value === undefined ? <UnavailableValue /> : formatDays(value);
}

/** A share in whole percent, or unavailable when there were no fixes. */
function percentOrUnavailable(value: number | undefined) {
  return value === undefined ? <UnavailableValue /> : `${Math.round(value)}%`;
}

/** The label of a timeline bucket: its date, or the week it starts. */
function bucketLabel(date: string, weekly: boolean) {
  return weekly
    ? translateWithParameters('analytics.activity.week_of', format(parseDate(date), 'MMM d'))
    : format(parseDate(date), 'MMM d');
}

/**
 * How fast security issues get fixed, against a remediation SLA per severity: the time to fix and the share fixed in
 * time over the period, compared with the period before, and the open issues already past their SLA.
 */
export default function SecurityRemediationPanel({
  data,
  onSlaSave,
  organization,
  weekly,
}: Readonly<Props>) {
  const isReport = useIsReport();
  const [slaOpen, setSlaOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const { previous, totals } = data;
  const compliance = share(totals.fixedWithinSla, totals.fixed);
  const previousCompliance = previous.complete
    ? share(previous.fixedWithinSla, previous.fixed)
    : undefined;
  const average = present(totals.averageTimeToFixMs);
  const previousAverage = present(previous.averageTimeToFixMs);
  const mttrChange = previous.complete ? getChange(average, previousAverage) : undefined;
  // Buckets carry an average once the server sends one. Older answers only have a median: the trend keeps that,
  // rather than drawing a median under an average label. The headline number is always the average.
  const trendUsesAverage = data.timeline.some(
    (bucket) => present(bucket.averageTimeToFixMs) !== undefined,
  );
  const trendMs = (bucket: {
    averageTimeToFixMs?: number | null;
    medianTimeToFixMs?: number | null;
  }) => (trendUsesAverage ? bucket.averageTimeToFixMs : bucket.medianTimeToFixMs);
  const trendLabel = translate(
    trendUsesAverage ? 'analytics.security.average' : 'analytics.security.median',
  );
  const vsPrevious = translate('analytics.activity.vs_previous_period');
  const incomplete = data.completeFrom > data.period.from;
  const integer = (value: number) => formatMeasure(value, MetricType.Integer);

  const saveSla = (slaDays: Record<string, number>) => {
    writeStoredSlaDays(organization, slaDays);
    setSaving(true);
    return onSlaSave(slaDays).then(
      () => {
        setSlaOpen(false);
        setSaving(false);
      },
      () => {
        setSaving(false);
      },
    );
  };

  return (
    <section
      aria-busy={saving}
      aria-labelledby="analytics-security-remediation"
      className={`sw-mb-8${saving ? ' sw-opacity-50' : ''}`}
    >
      <div className="sw-mb-4">
        <h3 className="sw-heading-md" id="analytics-security-remediation">
          {translate('analytics.security.title')}
        </h3>
        <Text as="p" isSubdued>
          {translate('analytics.security.description')}
        </Text>
      </div>

      <div className="sw-grid sw-grid-cols-4 sw-gap-4 sw-mb-6">
        <StatTile
          color={STATUS_COLORS.info}
          connectGaps
          delta={
            mttrChange === undefined
              ? undefined
              : toDelta(mttrChange, (r) => formatChange(r), false, vsPrevious)
          }
          icon={<IconClock />}
          info={translate('analytics.security.mttr.info')}
          label={translate('analytics.security.mttr')}
          trend={data.timeline.map((bucket) => toDays(trendMs(bucket)))}
        >
          {daysOrUnavailable(average)}
        </StatTile>
        <StatTile
          color={
            compliance === undefined || compliance >= 90
              ? STATUS_COLORS.success
              : STATUS_COLORS.warning
          }
          connectGaps
          delta={
            compliance === undefined || previousCompliance === undefined
              ? undefined
              : toDelta(
                  compliance - previousCompliance,
                  (r) => formatChange(r, ' pts'),
                  true,
                  vsPrevious,
                )
          }
          footnote={translateWithParameters(
            'analytics.security.compliance_footnote',
            integer(totals.fixedWithinSla),
            integer(totals.fixed),
          )}
          icon={<IconCheckCircle />}
          info={
            <InfoText text={translate('analytics.security.compliance.info')}>
              <SlaList severities={data.severities} />
            </InfoText>
          }
          label={translate('analytics.security.compliance')}
          trend={data.timeline.map(({ fixed, fixedWithinSla }) => share(fixedWithinSla, fixed))}
        >
          {percentOrUnavailable(compliance)}
        </StatTile>
        <StatTile
          color={STATUS_COLORS.success}
          delta={
            previous.complete && previous.fixed > 0
              ? toDelta(
                  getChange(totals.fixed, previous.fixed) ?? 0,
                  (r) => formatChange(r),
                  true,
                  vsPrevious,
                )
              : undefined
          }
          icon={<IconSecurityFinding />}
          info={translate('analytics.security.fixed.info')}
          label={translate('analytics.security.fixed')}
          trend={data.timeline.map(({ fixed }) => fixed)}
        >
          {integer(totals.fixed)}
        </StatTile>
        <StatTile
          color={totals.openPastSla > 0 ? STATUS_COLORS.danger : STATUS_COLORS.success}
          footnote={translateWithParameters(
            'analytics.security.open_footnote',
            integer(totals.open),
          )}
          icon={<IconWarning />}
          info={
            <InfoText text={translate('analytics.security.open_past_sla.info')}>
              <SlaList severities={data.severities} />
            </InfoText>
          }
          label={translate('analytics.security.open_past_sla')}
        >
          {integer(totals.openPastSla)}
        </StatTile>
      </div>

      <div className="sw-flex sw-flex-col sw-gap-6">
        <ChartCard
          action={
            isReport ? undefined : (
              <Button
                aria-label={translate('analytics.security.edit_sla')}
                onClick={() => setSlaOpen(true)}
                prefix={<IconEdit />}
                variety={ButtonVariety.DefaultGhost}
              >
                {translate('analytics.security.edit_sla')}
              </Button>
            )
          }
          description={translate('analytics.security.by_severity.description')}
          loading={saving}
          title={translate('analytics.security.by_severity')}
        >
          <Table
            className="sw-table-fixed"
            columnCount={COLUMNS.length}
            columnWidths={COLUMNS}
            header={
              <TableRow>
                <ContentCell>{translate('analytics.quality.severity')}</ContentCell>
                <ContentCell className="sw-justify-center sw-text-center">
                  {translate('analytics.security.sla')}
                </ContentCell>
                <ContentCell className="sw-justify-center sw-text-center">
                  {translate('analytics.security.fixed_short')}
                </ContentCell>
                <ContentCell className="sw-justify-center sw-text-center">
                  {translate('analytics.security.average')}
                </ContentCell>
                <ContentCell className="sw-justify-center sw-text-center">
                  {translate('analytics.security.within_sla')}
                </ContentCell>
                <ContentCell className="sw-justify-center sw-text-center">
                  {translate('analytics.security.open')}
                </ContentCell>
                <ContentCell className="sw-justify-center sw-text-center">
                  {translate('analytics.security.past_sla')}
                </ContentCell>
                <ContentCell className="sw-justify-center sw-text-center">
                  {translate('analytics.security.oldest')}
                </ContentCell>
              </TableRow>
            }
          >
            {data.severities.map((severity) => (
              <SeverityRow
                key={severity.severity}
                organization={organization}
                severity={severity}
              />
            ))}
          </Table>
        </ChartCard>

        <ChartCard
          description={translate('analytics.security.trend.description')}
          loading={saving}
          title={translate('analytics.security.trend')}
        >
          {totals.fixed > 0 ? (
            <LineTimeline
              // days with no fix have no average: join the days that do, so the trend is one line
              connectGaps
              formatValue={(days) => translateWithParameters(DAYS_KEY, Math.round(days))}
              points={data.timeline.map((bucket) => ({
                key: bucket.date,
                label: bucketLabel(bucket.date, weekly),
                values: { time: toDays(trendMs(bucket)) },
              }))}
              series={[
                {
                  color: STATUS_COLORS.info,
                  key: 'time',
                  label: trendLabel,
                },
              ]}
            />
          ) : (
            <Text isSubdued>{translate('analytics.security.no_fixes')}</Text>
          )}
        </ChartCard>
      </div>

      {incomplete && (
        <Text as="p" className="sw-mt-3" isSubdued>
          {translateWithParameters('analytics.security.retention_note', data.retentionDays)}{' '}
          <DateFormatter date={data.completeFrom} long={false} />
        </Text>
      )}

      {slaOpen && (
        <ConfigureSlaDialog
          initial={slaFieldsFrom(data.severities)}
          onClose={() => setSlaOpen(false)}
          onSave={saveSla}
          saving={saving}
        />
      )}
    </section>
  );
}

/** What the SLA is, with the days allowed for each severity, as the server applied them. */
export function SlaList({
  severities,
}: Readonly<{ severities: SecurityRemediation['severities'] }>) {
  return (
    <>
      <span>{translate('analytics.security.sla.info')}</span>
      <ul className="sw-flex sw-flex-col sw-gap-1">
        {severities.map(({ severity, slaDays }) => (
          <li className="sw-flex sw-justify-between sw-gap-6" key={severity}>
            <span>{translate('severity_impact', severity)}</span>
            <strong>{translateWithParameters(DAYS_KEY, slaDays)}</strong>
          </li>
        ))}
      </ul>
    </>
  );
}

/** A severity's remediation against its SLA, its open issues opening the issues page. */
function SeverityRow({
  organization,
  severity,
}: Readonly<{ organization: string; severity: SecurityRemediation['severities'][number] }>) {
  const scopedIssuesUrl = useScopedIssuesUrl();
  const integer = (value: number) => formatMeasure(value, MetricType.Integer);
  return (
    <TableRow>
      <ContentCell>{translate('severity_impact', severity.severity)}</ContentCell>
      <ContentCell className="sw-justify-center sw-text-center">
        {translateWithParameters(DAYS_KEY, severity.slaDays)}
      </ContentCell>
      <ContentCell className="sw-justify-center sw-text-center">
        {integer(severity.fixed)}
      </ContentCell>
      <ContentCell className="sw-justify-center sw-text-center">
        {daysOrUnavailable(severity.averageTimeToFixMs)}
      </ContentCell>
      <ContentCell className="sw-justify-center sw-text-center">
        {percentOrUnavailable(share(severity.fixedWithinSla, severity.fixed))}
      </ContentCell>
      <ContentCell className="sw-justify-center sw-text-center">
        {severity.open > 0 ? (
          <LinkStandalone
            to={scopedIssuesUrl(
              {
                issueStatuses: 'OPEN,CONFIRMED',
                impactSoftwareQualities: 'SECURITY',
                impactSeverities: severity.severity,
              },
              organization,
            )}
          >
            {integer(severity.open)}
          </LinkStandalone>
        ) : (
          '0'
        )}
      </ContentCell>
      <ContentCell
        className="sw-justify-center sw-text-center"
        style={
          severity.openPastSla > 0 ? { backgroundColor: tint(STATUS_COLORS.danger, 12) } : undefined
        }
      >
        {integer(severity.openPastSla)}
      </ContentCell>
      <ContentCell className="sw-justify-center sw-text-center">
        {daysOrUnavailable(severity.oldestOpenAgeMs)}
      </ContentCell>
    </TableRow>
  );
}

const SLA_FORM_ID = 'analytics-configure-sla';

/** The days the dialog opens with: what the server applied, or the default when a severity has no row. */
function slaFieldsFrom(severities: SecurityRemediation['severities']) {
  const applied = new Map(severities.map((row) => [row.severity, row.slaDays]));
  return Object.fromEntries(
    SLA_SEVERITIES.map((severity) => [
      severity,
      String(applied.get(severity) ?? SECURITY_REMEDIATION_SLA_DAYS[severity]),
    ]),
  );
}

/** The default SLA, as fields of the dialog. Reset changes only these fields. */
function defaultSlaFields() {
  return Object.fromEntries(
    SLA_SEVERITIES.map((severity) => [severity, String(SECURITY_REMEDIATION_SLA_DAYS[severity])]),
  );
}

/** A positive whole number of days, or none when the field is empty, zero, or not a whole number. */
function parsePositiveDays(value: string) {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const days = Number(trimmed);
  return days > 0 ? days : undefined;
}

/** Sets the remediation SLA in calendar days. Reset restores the defaults in the dialog only. */
function ConfigureSlaDialog({
  initial,
  onClose,
  onSave,
  saving,
}: Readonly<{
  initial: Record<string, string>;
  onClose: () => void;
  onSave: (slaDays: Record<string, number>) => Promise<void>;
  saving: boolean;
}>) {
  const [fields, setFields] = React.useState(initial);
  const parsed = SLA_SEVERITIES.map((severity) => parsePositiveDays(fields[severity] ?? ''));
  const valid = parsed.every((days) => days !== undefined);
  const days = Object.fromEntries(
    SLA_SEVERITIES.map((severity, index) => [severity, parsed[index] ?? 0]),
  );

  const invalidLabel = hasMessage('analytics.security.sla_invalid')
    ? translate('analytics.security.sla_invalid')
    : 'Enter a whole number of days greater than zero for each severity.';

  return (
    <Modal closeOnOverlayClick={!saving} onClose={onClose}>
      <div className="sw-mb-4">
        <h2 className="sw-heading-xl sw-m-0" id="modal_header_title">
          {translate('analytics.security.configure_sla')}
        </h2>
        <Text as="p" className="sw-mt-2 sw-mb-0" isSubdued>
          {translate('analytics.security.configure_sla.description')}
        </Text>
        {!valid && (
          <Text
            as="p"
            className="sw-mt-1 sw-mb-0"
            role="alert"
            style={{ color: STATUS_COLORS.danger }}
          >
            {invalidLabel}
          </Text>
        )}
      </div>

      <form
        className="sw-flex sw-flex-col sw-gap-3"
        id={SLA_FORM_ID}
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && !saving) {
            onSave(days);
          }
        }}
      >
        {SLA_SEVERITIES.map((severity) => {
          const id = `analytics-sla-${severity}`;
          const invalid = parsePositiveDays(fields[severity] ?? '') === undefined;
          return (
            <div className="sw-flex sw-items-center sw-justify-between sw-gap-4" key={severity}>
              <label htmlFor={id}>{translate('severity_impact', severity)}</label>
              <span className="sw-flex sw-items-center sw-gap-2">
                <InputField
                  id={id}
                  inputMode="numeric"
                  isInvalid={invalid}
                  min={1}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
                    const value = event.currentTarget.value;
                    setFields((current) => ({ ...current, [severity]: value }));
                  }}
                  size="small"
                  step={1}
                  style={{ width: 88 }}
                  type="number"
                  value={fields[severity] ?? ''}
                />
                <Text isSubdued>{translate('analytics.security.sla_days')}</Text>
              </span>
            </div>
          );
        })}
      </form>

      <div className="sw-flex sw-items-center sw-justify-between sw-gap-3 sw-mt-6">
        <Button
          isDisabled={saving}
          onClick={() => setFields(defaultSlaFields())}
          type="button"
          variety={ButtonVariety.DefaultGhost}
        >
          {translate('analytics.security.reset_sla')}
        </Button>
        <span className="sw-flex sw-items-center sw-gap-2">
          <Button
            form={SLA_FORM_ID}
            isDisabled={!valid || saving}
            isLoading={saving}
            type="submit"
            variety={ButtonVariety.Primary}
          >
            {translate('save')}
          </Button>
          <Button isDisabled={saving} onClick={onClose} type="button">
            {translate('cancel')}
          </Button>
        </span>
      </div>
    </Modal>
  );
}
