import type { ChapterResult } from '@nekori/api/plugin';

import { isPluginError, PluginError } from './pluginError';

export type CheckStatus =
  | 'passed'
  | 'failed'
  | 'empty'
  | 'blocked'
  | 'skipped'
  | 'timeout';

export type MethodCheck = {
  method: string;
  status: CheckStatus;
  durationMs: number;
  startedAt: number;
  finishedAt: number;
  reason?: string;
  count?: number;
  args?: unknown;
  result?: unknown;
  stack?: string;
};

// The SDK validates V3 result shapes. Treat checkpoints and challenge HTML as
// blocked checks rather than successful chapter fetches. A document-start producer
// is a valid fetch result; this checker does not prove the produced DOM is readable.
export function validateChapter(input: unknown): string {
  if (!input || typeof input !== 'object')
    throw new Error('Expected a V3 chapter');
  const chapter = input as ChapterResult;
  if (chapter.state === 'checkpoint')
    throw new Error('CHECK_BLOCKED ' + chapter.message);
  const value = chapter.html ?? '';
  if (
    chapter.state !== 'ready' ||
    (!value.trim() && !chapter.injectDocumentStartJavaScript?.trim())
  )
    throw new Error('chapter content is empty');
  if (
    /<title[^>]*>[^<]*(?:just a moment|attention required)[^<]*<\/title>|<(?:script|iframe)[^>]+(?:\/cdn-cgi\/challenge-platform\/|challenges\.cloudflare\.com)/i.test(
      value,
    )
  ) {
    throw new Error('CHECK_BLOCKED challenge HTML returned as chapter content');
  }
  return value;
}

const BLOCKED_PLUGIN_ERROR_CODES = new Set<string>([
  PluginError.Captcha,
  PluginError.Cloudflare,
  PluginError.RateLimited,
  PluginError.AuthRequired,
]);

export function classifyError(error: unknown): CheckStatus {
  if (isPluginError(error) && BLOCKED_PLUGIN_ERROR_CODES.has(error.code)) {
    return 'blocked';
  }
  const message = error instanceof Error ? error.message : String(error);
  const text = message.toLowerCase();
  if (text.includes('check_blocked')) return 'blocked';
  if (
    /captcha|cloudflare|challenge|access denied|forbidden|\b403\b|\b429\b|robot|rate limit|login required|unauthori[sz]ed|sign in/.test(
      text,
    )
  )
    return 'blocked';
  return 'failed';
}

export function errorReason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/[\r\n]+/g, ' ').slice(0, 240) || 'operation failed';
}

const SECRET_KEY =
  /(authorization|cookie|password|passwd|secret|token|api[-_]?key|session)/i;

/** Return a small, redacted value suitable for a diagnostic report. */
export function diagnosticPreview(
  value: unknown,
  depth = 0,
  result = false,
): unknown {
  if (result && depth === 0 && typeof value === 'string')
    return { type: 'string', length: value.length };
  if (typeof value === 'string') {
    const safe = redactText(value);
    return safe.length > 160 ? `${safe.slice(0, 157)}...` : safe;
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean')
    return value;
  if (depth > 2) return '[depth limit]';
  if (Array.isArray(value))
    return value
      .slice(0, 10)
      .map(item => diagnosticPreview(item, depth + 1, result));
  if (typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(
      value as Record<string, unknown>,
    ).slice(0, 20)) {
      output[key] = SECRET_KEY.test(key)
        ? '[redacted]'
        : result &&
            /^(content|body|html)$/i.test(key) &&
            typeof item === 'string'
          ? { type: 'string', length: item.length }
          : diagnosticPreview(item, depth + 1, result);
    }
    return output;
  }
  return `[${typeof value}]`;
}

export function diagnosticStack(error: unknown): string | undefined {
  const stack = error instanceof Error ? error.stack : undefined;
  return stack
    ? redactText(stack.replace(/[\r\n]+/g, '\n')).slice(0, 2000)
    : undefined;
}

export function diagnosticErrorReason(error: unknown): string {
  return redactText(errorReason(error));
}

function redactText(value: string): string {
  return value
    .replace(/(https?:\/\/)([^\s/@]+):([^\s/@]+)@/gi, '$1[redacted]@')
    .replace(
      /([?&](?:token|key|secret|password|authorization|auth|session)[^=]*=)[^&#\s]*/gi,
      '$1[redacted]',
    )
    .replace(/(Bearer\s+)[^\s]+/gi, '$1[redacted]');
}
