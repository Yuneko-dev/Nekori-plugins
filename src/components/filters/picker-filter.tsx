import type { InputType, ValueField } from '@nekori/api/plugin';
import React from 'react';

import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

type PickerFilterProps = {
  filter: Extract<ValueField, { type: InputType.Picker | InputType.Radio }>;
  value: string;
  set: (value: string) => void;
};

export function PickerFilter({ filter, value, set }: PickerFilterProps) {
  // Radix reserves the empty string; prefix every option so values never collide.
  const displayValue = ':' + value;
  const handleChange = (next: string) => set(next.slice(1));

  return (
    <div className="space-y-2">
      <Label className="text-sm font-medium">{filter.label}</Label>
      <Select value={displayValue} onValueChange={handleChange}>
        <SelectTrigger aria-label={filter.label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {filter.options.map(option => {
            return (
              <SelectItem key={option.value} value={':' + option.value}>
                {option.label || option.value || 'All'}
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
    </div>
  );
}
