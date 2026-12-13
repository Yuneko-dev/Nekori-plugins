import type { Exclusions, Option } from '@nekori/api/plugin';
import { ChevronDown } from 'lucide-react';
import React, { useState } from 'react';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { visibleGroupOptions } from '@/lib/filter-utils';

type Props = {
  kind: 'filter' | 'setting';
  filter: { label: string; options: readonly Option[] };
  value: readonly string[] | Exclusions;
  children: (options: readonly Option[]) => React.ReactNode;
};

export function CheckboxGroup({ kind, filter, value, children }: Props) {
  // null means closed. Draft selections belong to the sheet, not the search box.
  const [query, setQuery] = useState<string | null>(null);
  const expanded = kind === 'setting' || query !== null;
  const searchable = kind === 'filter' && filter.options.length > 15;
  return (
    <div className="space-y-3">
      {kind === 'setting' ? (
        <Label className="text-sm font-medium">{filter.label}</Label>
      ) : (
        <button
          type="button"
          aria-expanded={expanded}
          className="group flex w-full items-center justify-between gap-2 rounded-md py-2 text-left text-sm font-medium hover:bg-muted/50"
          onClick={() => setQuery(expanded ? null : '')}
        >
          {filter.label}
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 group-aria-expanded:rotate-180"
          />
        </button>
      )}
      {expanded && searchable && (
        <Input
          type="search"
          aria-label={'Search ' + filter.label}
          placeholder="Search"
          value={query ?? ''}
          onChange={event => setQuery(event.currentTarget.value)}
        />
      )}
      {expanded &&
        children(
          searchable
            ? visibleGroupOptions(filter.options, value, query ?? '')
            : filter.options,
        )}
    </div>
  );
}
