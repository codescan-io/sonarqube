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
import { Button, ButtonVariety, IconEdit, Text, TextSize } from '@sonarsource/echoes-react';
import * as React from 'react';
import { FlagMessage, InputField } from '~design-system';
import {
  HEALTH_SIGNALS,
  HealthSignal,
  HealthWeightValues,
  HealthWeights,
  resetHealthWeights,
  setHealthWeights,
} from '../../../api/analytics';
import { translate, translateWithParameters } from '../../../helpers/l10n';
import { HEALTH_SIGNAL_LABELS } from '../brief';
import { Health } from '../health';
import { useIsReport } from '../report';
import { STATUS_COLORS } from './charts/colors';
import InlineBar from './charts/InlineBar';

interface Props {
  health: Health;
  loading: boolean;
  onSaved: (weights: HealthWeights) => void;
  organization: string;
  /** Missing when they could not be read: the score then uses the defaults and cannot be edited. */
  weights?: HealthWeights;
}

const TOTAL = 100;
const FORM_ID = 'analytics-health-weights';
const DANGER_COLOR = 'var(--echoes-color-text-danger)';

type Inputs = Record<HealthSignal, string>;

/** A weight as typed: a whole number from 0 to 100, or undefined. */
function parseWeight(value: string) {
  const weight = Number(value);
  return value.trim() !== '' && Number.isInteger(weight) && weight >= 0 && weight <= TOTAL
    ? weight
    : undefined;
}

function toInputs(weights: HealthWeightValues) {
  return Object.fromEntries(
    HEALTH_SIGNALS.map((signal) => [signal, String(weights[signal])]),
  ) as Inputs;
}

/** Saves the weights, or goes back to the defaults when they are the defaults. */
function saveWeights(organization: string, next: HealthWeightValues, reset: boolean) {
  return reset ? resetHealthWeights(organization) : setHealthWeights(organization, next);
}

/** Escape leaves the editor without saving, and does not reach anything around the form. */
function cancelOnEscape(event: React.KeyboardEvent, editing: boolean, cancel: () => void) {
  if (editing && event.key === 'Escape') {
    event.stopPropagation();
    cancel();
  }
}

/**
 * The weight fields, and which one to focus and select once the editor opens: registerField keeps each field, and
 * setFocus names the one to focus once the fields show.
 */
function useFieldFocus(inputs: Inputs | undefined) {
  const fields = React.useRef<Partial<Record<HealthSignal, HTMLInputElement | null>>>({});
  const [focus, setFocus] = React.useState<HealthSignal>();

  React.useEffect(() => {
    if (inputs && focus) {
      fields.current[focus]?.focus();
      fields.current[focus]?.select();
      setFocus(undefined);
    }
  }, [inputs, focus]);

  const registerField = (signal: HealthSignal, element: HTMLInputElement | null) => {
    fields.current[signal] = element;
  };

  return { registerField, setFocus };
}

/**
 * What the health score is made of: each signal with its weight and how it scores. An organization administrator edits
 * the weights in place, from the pen beside any of them: every weight becomes a field at once, since together they must
 * add up to 100%. Saving the defaults goes back to them, so later changes to the defaults apply.
 */
export default function HealthBreakdown({
  health,
  loading,
  onSaved,
  organization,
  weights,
}: Readonly<Props>) {
  const isReport = useIsReport();
  const [inputs, setInputs] = React.useState<Inputs>();
  const [saving, setSaving] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const { registerField, setFocus } = useFieldFocus(inputs);

  const editable = weights !== undefined && !isReport;
  const editing = editable && inputs !== undefined;

  const startEditing = (signal: HealthSignal) => {
    if (weights) {
      setInputs(toInputs(weights.weights));
      setFailed(false);
      setFocus(signal);
    }
  };
  const cancel = () => {
    setInputs(undefined);
    setFailed(false);
  };
  const handleSave = (next: HealthWeightValues, reset: boolean) => {
    setSaving(true);
    setFailed(false);
    saveWeights(organization, next, reset).then(
      (saved) => {
        setSaving(false);
        setInputs(undefined);
        onSaved(saved);
      },
      () => {
        setSaving(false);
        setFailed(true);
      },
    );
  };
  const handleType = (signal: HealthSignal, typed: string) =>
    setInputs((previous) => previous && { ...previous, [signal]: typed });

  return (
    <form
      id={FORM_ID}
      noValidate
      onKeyDown={(event) => cancelOnEscape(event, editing, cancel)}
      onSubmit={(event) => event.preventDefault()}
    >
      <ul aria-busy={loading} className="sw-flex sw-flex-col sw-gap-3">
        {health.components.map(({ key, value, weight }) => (
          <SignalRow
            editable={editable}
            input={editing ? inputs[key as HealthSignal] : undefined}
            key={key}
            onEdit={startEditing}
            onRegister={registerField}
            onType={handleType}
            signal={key as HealthSignal}
            value={value}
            weight={weight}
          />
        ))}
      </ul>

      {editing ? (
        <WeightsFooter
          current={weights}
          failed={failed}
          inputs={inputs}
          onCancel={cancel}
          onRestoreDefaults={() => setInputs(toInputs(weights.defaults))}
          onSave={handleSave}
          saving={saving}
        />
      ) : (
        <WeightsNote weights={weights} />
      )}
    </form>
  );
}

/**
 * One signal of the score: its label and weight, and how it scores. While the weights are edited, the weight is a
 * field; otherwise it is the pen-marked chip that starts editing, or plain text when the weights cannot be edited.
 */
function SignalRow({
  editable,
  input,
  onEdit,
  onRegister,
  onType,
  signal,
  value,
  weight,
}: Readonly<{
  editable: boolean;
  /** The weight as typed, only while the weights are edited. */
  input?: string;
  onEdit: (signal: HealthSignal) => void;
  onRegister: (signal: HealthSignal, element: HTMLInputElement | null) => void;
  onType: (signal: HealthSignal, typed: string) => void;
  signal: HealthSignal;
  value?: number;
  weight: number;
}>) {
  const label = translate(HEALTH_SIGNAL_LABELS[signal]);
  return (
    <li
      className="sw-grid sw-items-center sw-gap-3"
      style={{ gridTemplateColumns: '1fr 150px', minHeight: 32 }}
    >
      <span className="sw-flex sw-items-center sw-gap-1 sw-min-w-0">
        {input === undefined ? (
          <WeightLabel
            editable={editable}
            label={label}
            onEdit={onEdit}
            signal={signal}
            weight={weight}
          />
        ) : (
          <WeightField
            input={input}
            label={label}
            onRegister={onRegister}
            onType={onType}
            signal={signal}
          />
        )}
      </span>
      {value === undefined ? (
        <Text className="sw-text-right">-</Text>
      ) : (
        <InlineBar
          color={value >= 80 ? STATUS_COLORS.success : STATUS_COLORS.warning}
          max={100}
          unit="%"
          value={value}
        />
      )}
    </li>
  );
}

/** The label and the field of a weight being edited; the field is marked invalid unless it holds a valid weight. */
function WeightField({
  input,
  label,
  onRegister,
  onType,
  signal,
}: Readonly<{
  input: string;
  label: string;
  onRegister: (signal: HealthSignal, element: HTMLInputElement | null) => void;
  onType: (signal: HealthSignal, typed: string) => void;
  signal: HealthSignal;
}>) {
  const id = `health-weight-${signal}`;
  const invalid = parseWeight(input) === undefined;
  return (
    <>
      <label className="sw-mr-2" htmlFor={id}>
        {label}
      </label>
      <InputField
        aria-invalid={invalid}
        id={id}
        inputMode="numeric"
        isInvalid={invalid}
        max={TOTAL}
        min={0}
        onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
          onType(signal, event.currentTarget.value)
        }
        ref={(element: HTMLInputElement | null) => {
          onRegister(signal, element);
        }}
        size="small"
        step={1}
        style={{ width: 64 }}
        type="number"
        value={input}
      />
      <Text isSubdued>%</Text>
    </>
  );
}

/** The label and weight of a signal: the weight opens the editor when the weights can be edited. */
function WeightLabel({
  editable,
  label,
  onEdit,
  signal,
  weight,
}: Readonly<{
  editable: boolean;
  label: string;
  onEdit: (signal: HealthSignal) => void;
  signal: HealthSignal;
  weight: number;
}>) {
  return (
    <>
      <Text>{label}</Text>
      {editable ? (
        <WeightChip
          aria-label={translateWithParameters('analytics.health.weights.edit', label, weight)}
          onClick={() => onEdit(signal)}
          title={translate('analytics.health.weights.edit_hint')}
          type="button"
        >
          {weight}%
          <IconEdit className="pen" />
        </WeightChip>
      ) : (
        <Text isSubdued>({weight}%)</Text>
      )}
    </>
  );
}

/** Says whose weights the score uses: the organization's own, or the defaults because its own could not be read. */
function WeightsNote({ weights }: Readonly<{ weights?: HealthWeights }>) {
  if (weights === undefined) {
    return (
      <Text as="p" className="sw-mt-4" isSubdued size={TextSize.Small}>
        {translate('analytics.health.weights.defaults_note')}
      </Text>
    );
  }
  return weights.custom ? (
    <Text as="p" className="sw-mt-4" isSubdued size={TextSize.Small}>
      {translate('analytics.health.weights.custom_note')}
    </Text>
  ) : null;
}

function WeightsFooter({
  current,
  failed,
  inputs,
  onCancel,
  onRestoreDefaults,
  onSave,
  saving,
}: Readonly<{
  current: HealthWeights;
  failed: boolean;
  inputs: Inputs;
  onCancel: () => void;
  onRestoreDefaults: () => void;
  onSave: (weights: HealthWeightValues, reset: boolean) => void;
  saving: boolean;
}>) {
  const parsed = HEALTH_SIGNALS.map((signal) => parseWeight(inputs[signal]));
  const allValid = parsed.every((weight) => weight !== undefined);
  const total = parsed.reduce<number>((sum, weight) => sum + (weight ?? 0), 0);
  const valid = allValid && total === TOTAL;
  const next = Object.fromEntries(
    HEALTH_SIGNALS.map((signal, i) => [signal, parsed[i] ?? 0]),
  ) as HealthWeightValues;
  const isDefault = HEALTH_SIGNALS.every((signal) => next[signal] === current.defaults[signal]);
  const unchanged =
    allValid &&
    (current.custom
      ? HEALTH_SIGNALS.every((signal) => next[signal] === current.weights[signal])
      : isDefault);

  return (
    <div
      className="sw-mt-4 sw-pt-3"
      style={{ borderTop: '1px solid var(--echoes-color-border-weak)' }}
    >
      {failed && (
        <FlagMessage className="sw-mb-3" variant="error">
          {translate('analytics.health.weights.save_error')}
        </FlagMessage>
      )}
      <div aria-live="polite" className="sw-flex sw-items-center sw-justify-between sw-gap-4">
        <Text isHighlighted>{translate('total')}</Text>
        <span className="sw-typo-semibold" style={{ color: valid ? undefined : DANGER_COLOR }}>
          {translateWithParameters('analytics.health.weights.total', total)}
        </span>
      </div>
      {!allValid && (
        <p className="sw-mt-1" style={{ color: DANGER_COLOR }}>
          {translate('analytics.health.weights.invalid')}
        </p>
      )}
      {allValid && total !== TOTAL && (
        <p className="sw-mt-1" style={{ color: DANGER_COLOR }}>
          {total < TOTAL
            ? translateWithParameters('analytics.health.weights.must_total', TOTAL - total)
            : translateWithParameters('analytics.health.weights.over_total', total - TOTAL)}
        </p>
      )}
      <div className="sw-flex sw-items-center sw-gap-2 sw-mt-3">
        <Button
          isDisabled={isDefault || saving}
          onClick={onRestoreDefaults}
          variety={ButtonVariety.DefaultGhost}
        >
          {translate('analytics.health.weights.restore_defaults')}
        </Button>
        <span className="sw-flex-1" />
        <Button isDisabled={saving} onClick={onCancel}>
          {translate('cancel')}
        </Button>
        <Button
          form={FORM_ID}
          isDisabled={!valid || unchanged || saving}
          isLoading={saving}
          onClick={() => onSave(next, isDefault)}
          type="submit"
          variety={ButtonVariety.Primary}
        >
          {translate('save')}
        </Button>
      </div>
    </div>
  );
}

/**
 * A weight that opens the editor: it reads as the plain percentage, with a faint pen that says it can be changed, and
 * looks like a control only on hover or keyboard focus.
 */
const WeightChip = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 4px;
  padding: 1px 6px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: none;
  color: var(--echoes-color-text-subdued);
  font: inherit;
  cursor: pointer;

  .pen {
    font-size: 0.875em;
    opacity: 0.55;
    transition: opacity 0.15s;
  }

  &:hover {
    border-color: var(--echoes-color-border-weak);
    background-color: var(--echoes-color-background-default-hover);
    color: var(--echoes-color-text-default);
  }

  &:hover .pen,
  &:focus-visible .pen {
    opacity: 1;
  }

  &:focus-visible {
    outline: var(--echoes-focus-border-width-default) solid var(--echoes-color-focus-default);
    outline-offset: var(--echoes-focus-border-offset-default);
  }
`;
