import { AlertCircle } from 'lucide-react';
import React from 'react';

import { Badge } from '@/components/ui/badge';

type PluginErrorAlertProps = {
  error: unknown;
  className?: string;
};

export function PluginErrorAlert({ error, className }: PluginErrorAlertProps) {
  if (!error) return null;

  const status =
    error instanceof Error &&
    'status' in error &&
    typeof error.status === 'number'
      ? error.status
      : undefined;
  const url =
    error instanceof Error && 'url' in error && typeof error.url === 'string'
      ? error.url
      : undefined;
  const message =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : String(error);

  return (
    <div
      className={`p-4 border border-destructive/50 bg-destructive/10 rounded-lg space-y-1.5 ${className || ''}`}
      role="alert"
    >
      <div className="flex items-center gap-2 flex-wrap">
        <AlertCircle className="w-4 h-4 text-destructive shrink-0" />
        {status !== undefined && (
          <Badge variant="outline" className="text-[11px] font-mono">
            HTTP {status}
          </Badge>
        )}
        <p className="text-sm font-medium text-destructive">{message}</p>
      </div>
      {url && (
        <p className="text-xs text-muted-foreground font-mono break-all pl-6">
          {url}
        </p>
      )}
    </div>
  );
}
