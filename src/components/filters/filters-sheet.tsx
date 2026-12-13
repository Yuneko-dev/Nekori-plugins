import type { InputEnvelope } from '@nekori/api';
import {
  type FilterNode,
  resolveValues,
  type Values,
} from '@nekori/api/plugin';
import { RotateCcw } from 'lucide-react';
import React, { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import type { DevSource } from '@/lib/v3-host';

import { InputFields } from './input-fields';

type Props = {
  onOpenChange: (open: boolean) => void;
  plugin: DevSource;
  schema: InputEnvelope<FilterNode>;
  values: Values;
  apply: (values: Values) => void;
};

export function FiltersSheet({
  onOpenChange,
  plugin,
  schema,
  values,
  apply,
}: Props) {
  const [draft, setDraft] = useState(() =>
    resolveValues(schema.definitions, values),
  );
  const [resetVersion, setResetVersion] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Filters</SheetTitle>
          <SheetDescription>
            Customize your search with these filter options
          </SheetDescription>
        </SheetHeader>
        <form
          ref={form}
          className="py-6 space-y-4"
          onSubmit={event => event.preventDefault()}
        >
          {schema.definitions.length ? (
            <InputFields
              key={resetVersion}
              plugin={plugin}
              kind="filter"
              definitions={schema.definitions}
              values={draft}
              set={(key, value) =>
                setDraft(current => ({ ...current, [key]: value }))
              }
            />
          ) : (
            <p className="text-sm text-muted-foreground text-center py-8">
              No filters available
            </p>
          )}
        </form>
        <SheetFooter className="flex-col sm:flex-col gap-2">
          <Button
            onClick={() => {
              if (form.current?.reportValidity()) apply(draft);
            }}
            className="w-full"
          >
            Apply Filters
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setDraft(schema.values);
              setResetVersion(v => v + 1);
            }}
            className="w-full gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            Reset to Default
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
