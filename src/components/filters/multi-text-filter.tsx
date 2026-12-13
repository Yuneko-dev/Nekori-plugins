import type { InputType, ValueField, Values } from '@nekori/api/plugin';
import { Plus, X } from 'lucide-react';
import React, { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useFilterSuggestions } from '@/hooks/useFilterSuggestions';
import { addMultiTextValues } from '@/lib/filter-utils';
import type { DevSource } from '@/lib/v3-host';

import { FilterSuggestionsList } from './filter-suggestions-list';

type MultiTextFilterProps = {
  filter: Extract<ValueField, { type: InputType.MultiText }>;
  value: readonly string[];
  set: (value: string[]) => void;
  plugin: DevSource;
  kind: 'filter' | 'setting';
  values: Values;
};

export function MultiTextFilter({
  filter,
  value,
  set,
  plugin,
  kind,
  values,
}: MultiTextFilterProps) {
  const [draft, setDraft] = useState('');
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const autocompleteEnabled = filter.autocomplete === true;

  const { suggestions, loading } = useFilterSuggestions({
    plugin,
    kind,
    values,
    filterKey: filter.key,
    query: draft,
    enabled: autocompleteEnabled && focused && !dismissed,
  });

  const commitValue = (raw: string) => {
    const next = addMultiTextValues(value, raw);
    if (next.length !== value.length) {
      set(next);
    }
    setDraft('');
    setDismissed(false);
  };

  const removeValue = (item: string) => {
    set(value.filter(entry => entry !== item));
  };

  const filteredSuggestions = suggestions.filter(
    option => !value.includes(option.value),
  );
  const showDropdown =
    autocompleteEnabled &&
    focused &&
    !dismissed &&
    draft.trim().length > 0 &&
    (loading || filteredSuggestions.length > 0);

  return (
    <div className="space-y-2 relative">
      <Label htmlFor={filter.key} className="text-sm font-medium">
        {filter.label}
      </Label>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map(item => (
            <Badge
              key={item}
              variant="secondary"
              className="gap-1 pr-1 max-w-full"
            >
              <span className="truncate">{item}</span>
              <button
                type="button"
                onClick={() => removeValue(item)}
                className="rounded-full p-0.5 hover:bg-muted-foreground/20"
                aria-label={`Remove ${item}`}
              >
                <X className="w-3 h-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Input
          id={filter.key}
          value={draft}
          pattern={kind === 'filter' ? '\\s*' : undefined}
          title="Press Enter or + to add this item, or clear the text."
          onChange={e => {
            setDismissed(false);
            setDraft(e.target.value);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={e => {
            if (e.key === 'Enter' && draft.trim()) {
              e.preventDefault();
              commitValue(draft);
            } else if (e.key === 'Backspace' && !draft && value.length > 0) {
              set(value.slice(0, -1));
            } else if (e.key === 'Escape') {
              setDismissed(true);
            }
          }}
          onPaste={e => {
            const pasted = e.clipboardData.getData('text');
            if (/[\r\n]/.test(pasted)) {
              e.preventDefault();
              commitValue(pasted);
            }
          }}
          placeholder={`Add ${filter.label.toLowerCase()}...`}
          autoComplete="off"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={!draft.trim()}
          onClick={() => commitValue(draft)}
          aria-label={`Add ${filter.label}`}
        >
          <Plus className="w-4 h-4" />
        </Button>
      </div>
      {showDropdown && (
        <FilterSuggestionsList
          suggestions={filteredSuggestions}
          loading={loading}
          onSelect={option => commitValue(option.value)}
        />
      )}
    </div>
  );
}
