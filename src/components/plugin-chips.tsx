import React from 'react';

import { Badge } from '@/components/ui/badge';
import { getPluginChips, type PluginMetadata } from '@/lib/plugin-metadata';

export default function PluginChips({ plugin }: { plugin: PluginMetadata }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {getPluginChips(plugin).map(chip => (
        <Badge
          key={chip.label}
          title={'title' in chip ? chip.title : undefined}
          className={`rounded-full px-2 py-0 text-[11px] leading-[18px] ${chip.color}`}
        >
          {chip.label}
        </Badge>
      ))}
    </span>
  );
}
