import { Moon, Sun } from 'lucide-react';
import React from 'react';

import PluginChips from '@/components/plugin-chips';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/hooks/useTheme';
import type { PluginMetadata } from '@/lib/plugin-metadata';

type PluginHeaderProps = {
  selectedPlugin?: PluginMetadata;
};

export default function PluginHeader({ selectedPlugin }: PluginHeaderProps) {
  const { theme, setTheme } = useTheme();

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  const isDark = theme === 'dark';

  return (
    <header className="shrink-0 border-b border-border">
      <div className="px-8 py-4 flex items-center justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sm bg-[var(--color-accent-soft)] text-xl font-semibold text-[var(--color-accent-strong)] transition-colors">
            ね
          </span>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-foreground">
              Plugin Playground
            </h1>
            {selectedPlugin && (
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span className="[overflow-wrap:anywhere]">
                  {selectedPlugin.name}
                </span>
                <PluginChips plugin={selectedPlugin} />
              </p>
            )}
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          className="h-9 w-9"
          aria-label="Toggle theme"
          title={`Theme: ${theme}`}
        >
          {isDark ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        </Button>
      </div>
    </header>
  );
}
