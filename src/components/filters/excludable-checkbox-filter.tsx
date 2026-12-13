import type { Exclusions, InputType, ValueField } from '@nekori/api/plugin';
import React from 'react';

import { Badge } from '@/components/ui/badge';

import { CheckboxGroup } from './checkbox-group';

type ExcludableCheckboxFilterProps = {
  kind: 'filter' | 'setting';
  filter: Extract<ValueField, { type: InputType.XCheckbox }>;
  value: Exclusions;
  set: (value: Exclusions) => void;
};

type CheckState = 'unchecked' | 'included' | 'excluded';

export function ExcludableCheckboxFilter({
  kind,
  filter,
  value,
  set,
}: ExcludableCheckboxFilterProps) {
  const getState = (optionValue: string): CheckState => {
    if (value.include.includes(optionValue)) return 'included';
    if (value.exclude.includes(optionValue)) return 'excluded';
    return 'unchecked';
  };

  const toggleOption = (optionValue: string) => {
    const currentState = getState(optionValue);
    let newInclude = value.include;
    let newExclude = value.exclude;

    switch (currentState) {
      case 'unchecked':
        // Unchecked -> Included
        newInclude = [...newInclude, optionValue];
        break;
      case 'included':
        // Included -> Excluded
        newInclude = newInclude.filter(v => v !== optionValue);
        newExclude = [...newExclude, optionValue];
        break;
      case 'excluded':
        // Excluded -> Unchecked
        newExclude = newExclude.filter(v => v !== optionValue);
        break;
    }

    set({ include: newInclude, exclude: newExclude });
  };

  return (
    <CheckboxGroup kind={kind} filter={filter} value={value}>
      {options => (
        <>
          <div className="space-y-2">
            {options.map(option => {
              const state = getState(option.value);
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => toggleOption(option.value)}
                  className="flex items-center justify-between w-full px-3 py-2 text-sm rounded-md border border-border hover:bg-muted/50 transition-colors"
                >
                  <span className="text-foreground">{option.label}</span>
                  {state === 'included' && (
                    <Badge variant="default" className="text-xs">
                      Include
                    </Badge>
                  )}
                  {state === 'excluded' && (
                    <Badge variant="destructive" className="text-xs">
                      Exclude
                    </Badge>
                  )}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            Click once to include, twice to exclude, three times to reset
          </p>
        </>
      )}
    </CheckboxGroup>
  );
}
