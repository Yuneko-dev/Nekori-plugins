import {
  InputType,
  type InputValue,
  type SettingNode,
  SettingPersistence,
  type ValueField,
  type Values,
} from '@nekori/api/plugin';
import React, { useState } from 'react';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { DevSource } from '@/lib/v3-host';

import { CheckboxFilter } from './checkbox-filter';
import { ExcludableCheckboxFilter } from './excludable-checkbox-filter';
import { MultiTextFilter } from './multi-text-filter';
import { PickerFilter } from './picker-filter';
import { SwitchFilter } from './switch-filter';
import { TextFilter } from './text-filter';

type Props = {
  plugin: DevSource;
  kind: 'filter' | 'setting';
  definitions: readonly SettingNode[];
  values: Values;
  set: (key: string, value: InputValue) => void;
};

// The SDK validates each envelope and resolves obsolete options before rendering.
function fieldValue<F extends ValueField>(
  field: F,
  values: Values,
): F['defaultValue'] {
  return (values[field.key] ?? field.defaultValue) as F['defaultValue'];
}

function localDateTime(value: string) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, -1);
}

function NumericInput({
  value,
  change,
  ...attrs
}: {
  value: number;
  change: (value: number) => void;
  type: 'number' | 'range';
  min?: number;
  max?: number;
  step: number | 'any';
}) {
  // A minus sign, empty input or a partially typed bound isn't a setting yet.
  const [draft, setDraft] = useState<string>();
  return (
    <Input
      {...attrs}
      value={draft ?? value}
      onChange={e => {
        const input = e.currentTarget;
        setDraft(input.value);
        if (input.validity.valid && Number.isFinite(input.valueAsNumber))
          change(input.valueAsNumber);
      }}
      onBlur={() => setDraft(undefined)}
    />
  );
}

function Field({
  field,
  plugin,
  kind,
  values,
  set,
}: Omit<Props, 'definitions'> & { field: ValueField }) {
  const change = (value: InputValue) => set(field.key, value);
  switch (field.type) {
    case InputType.Checkbox:
      return (
        <CheckboxFilter
          kind={kind}
          filter={field}
          value={fieldValue(field, values)}
          set={change}
        />
      );
    case InputType.XCheckbox:
      return (
        <ExcludableCheckboxFilter
          kind={kind}
          filter={field}
          value={fieldValue(field, values)}
          set={change}
        />
      );
    case InputType.Switch:
      return (
        <SwitchFilter
          filter={field}
          value={fieldValue(field, values)}
          set={change}
        />
      );
    case InputType.Picker:
      return (
        <PickerFilter
          filter={field}
          value={fieldValue(field, values)}
          set={change}
        />
      );
    case InputType.Radio:
      return (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{field.label}</legend>
          {field.options.map(option => (
            <label
              key={option.value}
              className="flex items-center gap-2 text-sm"
            >
              <input
                type="radio"
                name={field.key}
                checked={fieldValue(field, values) === option.value}
                onChange={() => change(option.value)}
              />
              {option.label}
            </label>
          ))}
        </fieldset>
      );
    case InputType.Text:
      return (
        <TextFilter
          filter={field}
          set={change}
          value={fieldValue(field, values)}
          plugin={plugin}
          kind={kind}
          values={values}
        />
      );
    case InputType.MultiText:
      return (
        <MultiTextFilter
          filter={field}
          set={change}
          value={fieldValue(field, values)}
          plugin={plugin}
          kind={kind}
          values={values}
        />
      );
    case InputType.Password:
    case InputType.Color:
      return (
        <Label className="flex-col items-start gap-2">
          {field.label}
          <Input
            type={field.type}
            autoComplete="off"
            value={fieldValue(field, values)}
            onChange={e => change(e.target.value)}
          />
        </Label>
      );
    case InputType.DateTime:
      return (
        <Label className="flex-col items-start gap-2">
          {field.label}
          <Input
            type="datetime-local"
            step="0.001"
            value={localDateTime(fieldValue(field, values))}
            onChange={e => {
              const date = new Date(e.target.value);
              if (
                Number.isFinite(date.getTime()) &&
                date.getUTCFullYear() >= 1 &&
                date.getUTCFullYear() <= 9999
              )
                change(date.toISOString());
            }}
          />
        </Label>
      );
    case InputType.Number:
    case InputType.Range: {
      const value = fieldValue(field, values);
      const slider =
        field.type === InputType.Range &&
        field.min !== undefined &&
        field.max !== undefined;
      return (
        <Label className="flex-col items-start gap-2">
          {field.label}
          {slider && <span aria-hidden="true">{value}</span>}
          <NumericInput
            type={slider ? 'range' : 'number'}
            min={field.min}
            max={field.max}
            step={field.step ?? 'any'}
            value={value}
            change={change}
          />
        </Label>
      );
    }
  }
}

export function InputFields({ definitions, ...props }: Props) {
  return definitions.map((field, index) => {
    if (field.type === InputType.Separator) return <hr key={'sep:' + index} />;
    if (field.type === InputType.Group)
      return (
        <fieldset key={'group:' + index} className="space-y-4">
          <legend className="font-semibold">{field.label}</legend>
          <InputFields definitions={field.children} {...props} />
        </fieldset>
      );
    return (
      <div key={'field:' + field.key} className="space-y-1">
        <Field field={field} {...props} />
        {props.kind === 'setting' && field.requiresRestart && (
          <p className="text-xs text-muted-foreground">
            Restart the app to apply changes
          </p>
        )}
        {field.persistence &&
          field.persistence !== SettingPersistence.Persistent && (
            <p className="text-xs text-muted-foreground">
              {field.persistence === SettingPersistence.Session
                ? 'This session only'
                : 'Until plugin update'}
            </p>
          )}
      </div>
    );
  });
}
