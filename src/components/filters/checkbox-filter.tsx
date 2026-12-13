import type { InputType, ValueField } from '@nekori/api/plugin';
import React from 'react';

import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';

import { CheckboxGroup } from './checkbox-group';

type CheckboxFilterProps = {
  kind: 'filter' | 'setting';
  filter: Extract<ValueField, { type: InputType.Checkbox }>;
  value: readonly string[];
  set: (value: string[]) => void;
};

export function CheckboxFilter({
  kind,
  filter,
  value,
  set,
}: CheckboxFilterProps) {
  const toggleOption = (optionValue: string) => {
    if (value.includes(optionValue)) {
      set(value.filter(v => v !== optionValue));
    } else {
      set([...value, optionValue]);
    }
  };

  return (
    <CheckboxGroup kind={kind} filter={filter} value={value}>
      {options => (
        <div className="space-y-2">
          {options.map(option => (
            <div key={option.value} className="flex items-center space-x-2">
              <Checkbox
                id={`${filter.key}-${option.value}`}
                checked={value.includes(option.value)}
                onCheckedChange={() => toggleOption(option.value)}
              />
              <Label
                htmlFor={`${filter.key}-${option.value}`}
                className="text-sm font-normal cursor-pointer"
              >
                {option.label}
              </Label>
            </div>
          ))}
        </div>
      )}
    </CheckboxGroup>
  );
}
