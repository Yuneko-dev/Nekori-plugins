import type { LoadedSource } from '@nekori/api';
import { type InputValue, validateSchema } from '@nekori/api/plugin';

import plugins, { readBundle } from '@/provider/plugin-registry';

import {
  type CheckStatus,
  classifyError,
  diagnosticErrorReason,
  diagnosticPreview,
  diagnosticStack,
  type MethodCheck,
  validateChapter,
} from './plugin-check-validation';
import { createDevHost, type DevSource } from './v3-host';

type CheckOptions = {
  id: string;
  timeout: number;
  query?: string;
  novel?: string;
  chapter?: string;
  settings?: Record<string, unknown>;
  method?: DebugMethod;
  args?: unknown[];
  debug?: boolean;
  inspect?: boolean;
};

type DebugMethod = Exclude<keyof LoadedSource, 'metadata'>;

export type PluginCheckResult = {
  id: string;
  name: string;
  methods: MethodCheck[];
  status: CheckStatus;
  mode?: 'smoke' | 'single_method';
};

export async function checkPlugin(
  entry: string,
  options: CheckOptions,
): Promise<PluginCheckResult> {
  const host = createDevHost();
  const { id } = options;
  const item = plugins.find(p => p.id === id && p.entry === entry);
  try {
    if (!item) throw new Error('Compiled entry not found: ' + entry);
    const code = await readBundle(item);
    let plugin = await host.open(item, code);
    const settings = Object.entries(options.settings ?? {});
    if (settings.length) {
      const schema = validateSchema(
        (await plugin.settings()).definitions,
        'setting',
      );
      const sessions = new Set(
        schema
          .filter(field => field.persistence === 'session')
          .map(field => field.key),
      );
      const save = ([storageKey, value]: [string, unknown]) =>
        plugin.settingSet({ storageKey, value: value as InputValue });
      const durable = settings.filter(([key]) => !sessions.has(key));
      for (const pair of durable) await save(pair);
      // Reopen after durable setup so resolveBaseUrl observes the configured settings once.
      if (durable.length) plugin = await host.open(item, code);
      for (const pair of settings) if (sessions.has(pair[0])) await save(pair);
    }
    if (options.method)
      return await runDebug(
        plugin,
        { ...options, timeout: options.inspect ? 0 : options.timeout },
        plugin.name,
      );
    return await smoke(plugin, options);
  } catch (error) {
    const status = classifyError(error);
    return {
      id,
      name: item?.name ?? id,
      status,
      methods: [record('load', status, 0, diagnosticErrorReason(error))],
    };
  } finally {
    await host.close();
  }
}

async function smoke(
  plugin: DevSource,
  options: CheckOptions,
): Promise<PluginCheckResult> {
  const methods: MethodCheck[] = [];
  const timeout = Math.max(1, options.timeout);
  const name = plugin.name;
  let timedOut = false;

  const run = async <T>(
    method: string,
    action: () => Promise<T>,
    empty?: (value: T) => boolean,
    args?: unknown[],
  ) => {
    if (timedOut) {
      methods.push(record(method, 'skipped', 0, 'skipped after timeout'));
      return undefined;
    }
    const startedAt = Date.now();
    try {
      const value = await withTimeout(action(), timeout);
      const durationMs = Date.now() - startedAt;
      const reportArgs = args;
      if (empty?.(value)) {
        methods.push(
          record(
            method,
            'empty',
            durationMs,
            'returned no results',
            0,
            startedAt,
            reportArgs,
            undefined,
            options.debug ? value : undefined,
          ),
        );
      } else {
        methods.push(
          record(
            method,
            'passed',
            durationMs,
            undefined,
            countOf(value),
            startedAt,
            reportArgs,
            undefined,
            options.debug ? value : undefined,
          ),
        );
      }
      return value;
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      const status =
        error instanceof TimeoutError ? 'timeout' : classifyError(error);
      methods.push(
        record(
          method,
          status,
          durationMs,
          diagnosticErrorReason(error),
          undefined,
          startedAt,
          args,
          error,
        ),
      );
      if (status === 'timeout') timedOut = true;
      return undefined;
    }
  };

  const homepage = await run('homepage', () => plugin.homepage());
  const card = homepage?.[0];
  const action =
    card?.type === 'custom'
      ? ({ type: card.type, value: card.value } as const)
      : card;
  const page = 1;
  const popular = action
    ? await run(
        'homepageAction',
        () => plugin.homepageAction({ action, page }),
        result => !result.items.length,
        [{ action, page }],
      )
    : undefined;
  if (!action)
    methods.push(record('homepageAction', 'skipped', 0, 'no homepage entry'));
  const query = options.query || popular?.items[0]?.title;
  const searched = query
    ? await run(
        'search',
        () => plugin.search({ query, page }),
        result => !result.items.length,
        [{ query, page }],
      )
    : undefined;
  if (!query) methods.push(record('search', 'skipped', 0, 'no search query'));
  const work =
    options.novel || popular?.items[0]?.path || searched?.items[0]?.path;
  const details = work
    ? await run('details', () => plugin.details({ path: work }), undefined, [
        { path: work },
      ])
    : undefined;
  if (!work)
    methods.push(record('details', 'skipped', 0, 'no work path available'));
  const number = (details?.totalPages ?? 1) > 1 ? 2 : 1;
  const chapters =
    details?.layout === 'paged' && work
      ? await run(
          'getChapterPage',
          () => plugin.getChapterPage({ path: work, page: number }),
          result => !result.chapters.length,
          [{ path: work, page: number }],
        )
      : undefined;
  const path =
    options.chapter ||
    details?.chapters[0]?.path ||
    chapters?.chapters[0]?.path;
  if (path && work) {
    await run(
      'chapter',
      async () => {
        const result = await plugin.chapter({ path, work });
        validateChapter(result);
        return result;
      },
      undefined,
      [{ path, work }],
    );
  } else
    methods.push(
      record('chapter', 'skipped', 0, 'missing chapter or work path'),
    );
  for (const kind of ['work', 'chapter'] as const) {
    const target = kind === 'work' ? work : path;
    if (target)
      await run(
        'resolveUrl:' + kind,
        () => plugin.resolveUrl({ path: target, kind }),
        undefined,
        [{ path: target, kind }],
      );
  }
  return {
    id: options.id,
    name,
    methods,
    status: summarize(methods),
    mode: 'smoke',
  };
}

async function runDebug(
  plugin: DevSource,
  options: CheckOptions,
  name: string,
): Promise<PluginCheckResult> {
  const method = options.method!;
  const args = options.args;
  if (!Array.isArray(args)) {
    const error = new Error('debug method requires --args as a JSON array');
    const check = record(
      method,
      'failed',
      0,
      error.message,
      undefined,
      Date.now(),
      [],
      error,
    );
    return {
      id: options.id,
      name,
      methods: [check],
      status: 'failed',
      mode: 'single_method',
    };
  }
  if (options.inspect) {
    // Pause with plugin source loaded so Step Into enters the selected method.
    // eslint-disable-next-line no-debugger
    debugger;
  }
  const startedAt = Date.now();
  try {
    if (
      args.length > 1 ||
      (args.length &&
        (!args[0] || typeof args[0] !== 'object' || Array.isArray(args[0])))
    )
      throw new Error('V3 arguments must be [] or one input object');
    const invoke = plugin[method] as (arg?: unknown) => Promise<unknown>;
    const value = await withTimeout(invoke(args[0]), options.timeout);
    if (method === 'chapter') validateChapter(value);
    const count = countOf(value);
    const status =
      ['homepageAction', 'search', 'getChapterPage'].includes(method) &&
      count === 0
        ? 'empty'
        : 'passed';
    const check = record(
      method,
      status,
      Date.now() - startedAt,
      status === 'empty' ? 'returned no results' : undefined,
      count,
      startedAt,
      args,
      undefined,
      value,
    );
    return {
      id: options.id,
      name,
      methods: [check],
      status,
      mode: 'single_method',
    };
  } catch (error) {
    const status =
      error instanceof TimeoutError ? 'timeout' : classifyError(error);
    const check = record(
      method,
      status,
      Date.now() - startedAt,
      diagnosticErrorReason(error),
      undefined,
      startedAt,
      args,
      error,
    );
    return {
      id: options.id,
      name,
      methods: [check],
      status,
      mode: 'single_method',
    };
  }
}

function withTimeout<T>(promise: Promise<T>, timeout: number): Promise<T> {
  if (timeout <= 0) return promise;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError()), timeout);
    promise.then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

class TimeoutError extends Error {
  constructor() {
    super('method timed out');
  }
}

function record(
  method: string,
  status: CheckStatus,
  durationMs: number,
  reason?: string,
  count?: number,
  startedAt = Date.now(),
  args?: unknown[],
  error?: unknown,
  result?: unknown,
): MethodCheck {
  return {
    method,
    status,
    durationMs,
    startedAt,
    finishedAt: startedAt + durationMs,
    ...(reason ? { reason } : {}),
    ...(count === undefined ? {} : { count }),
    ...(args === undefined ? {} : { args: diagnosticPreview(args) }),
    ...(result === undefined
      ? {}
      : { result: diagnosticPreview(result, 0, true) }),
    ...(error === undefined ? {} : { stack: diagnosticStack(error) }),
  };
}

function countOf(value: unknown): number | undefined {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === 'object') {
    if ('items' in value && Array.isArray(value.items))
      return value.items.length;
    if ('chapters' in value && Array.isArray(value.chapters))
      return value.chapters.length;
  }
  return undefined;
}

function summarize(methods: MethodCheck[]): CheckStatus {
  if (methods.some(method => method.status === 'timeout')) return 'timeout';
  if (methods.some(method => method.status === 'blocked')) return 'blocked';
  if (methods.some(method => method.status === 'failed')) return 'failed';
  if (methods.some(method => method.status === 'empty')) return 'empty';
  const required = new Set([
    'homepage',
    'homepageAction',
    'search',
    'details',
    'chapter',
  ]);
  if (
    methods.some(
      method => required.has(method.method) && method.status === 'skipped',
    )
  )
    return 'skipped';
  if (methods.some(method => method.status === 'passed')) return 'passed';
  return 'skipped';
}
