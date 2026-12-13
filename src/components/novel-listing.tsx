import FavoriteIcon from '@mui/icons-material/Favorite';
import LabelIcon from '@mui/icons-material/Label';
import type { InputEnvelope } from '@nekori/api';
import {
  type FilterNode,
  type HomepageEntry,
  HomepageType,
  type Page,
  type Values,
  type Work,
} from '@nekori/api/plugin';
import { BookOpen, Filter, Search } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';

import { FiltersSheet } from '@/components/filters/filters-sheet';
import { NovelCard } from '@/components/novel-card';
import { PluginErrorAlert } from '@/components/plugin-error-alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { listingRequest } from '@/lib/filter-utils';
import { useAppStore } from '@/store';

type Props = {
  mode: 'home' | 'search';
  onNavigateToParseNovel: () => void;
};

// Google Material Symbols Outlined, release_alert_24px.svg (Apache-2.0).
// https://github.com/google/material-design-icons/tree/master/symbols/web/release_alert/materialsymbolsoutlined
function ReleaseAlertIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 -960 960 960" fill="currentColor">
      <path d="m344-60-76-128-144-32 14-148-98-112 98-112-14-148 144-32 76-128 136 58 136-58 76 128 144 32-14 148 98 112-98 112 14 148-144 32-76 128-136-58-136 58Zm34-102 102-44 104 44 56-96 110-26-10-112 74-84-74-86 10-112-110-24-58-96-102 44-104-44-56 96-110 24 10 112-74 86 74 84-10 114 110 24 58 96Zm102-318Zm0 200q17 0 28.5-11.5T520-320q0-17-11.5-28.5T480-360q-17 0-28.5 11.5T440-320q0 17 11.5 28.5T480-280Zm-40-160h80v-240h-80v240Z" />
    </svg>
  );
}

export default function NovelListing({ mode, onNavigateToParseNovel }: Props) {
  const plugin = useAppStore(state => state.plugin);
  const setParseNovelPath = useAppStore(state => state.setParseNovelPath);
  const [entries, setEntries] = useState<readonly HomepageEntry[]>([]);
  const [selected, setSelected] = useState<HomepageEntry>();
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<Page<Work> & { page: number }>();
  const [loading, setLoading] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [schema, setSchema] = useState<InputEnvelope<FilterNode>>();
  const [filters, setFilters] = useState<Values>();
  const [error, setError] = useState<unknown>();
  const generation = useRef(0);
  const search = mode === 'search';
  const Icon = search ? Search : BookOpen;
  const request = listingRequest(selected, query, filters);
  const canFetch = plugin && !loading && !!request;

  useEffect(() => {
    const id = ++generation.current;
    setResult(undefined);
    setQuery('');
    setFiltersOpen(false);
    setFilters(undefined);
    setSchema(undefined);
    setEntries([]);
    setSelected(undefined);
    setError(undefined);
    setLoading(false);
    if (!plugin || search) return;
    setLoading(true);
    void plugin
      .homepage()
      .then(items => {
        if (generation.current !== id) return;
        setEntries(items);
        setSelected(items[0]);
      })
      .catch(e => {
        if (generation.current === id) setError(e);
      })
      .finally(() => {
        if (generation.current === id) setLoading(false);
      });
    return () => {
      ++generation.current;
    };
  }, [plugin, search]);

  const fetchPage = async (page: number, submitted = request) => {
    if (!plugin || !submitted) return;
    const id = ++generation.current;
    setLoading(true);
    setError(undefined);
    if (page === 1) setResult(undefined);
    try {
      const data =
        'action' in submitted
          ? await plugin.homepageAction({ ...submitted, page })
          : await plugin.search({ ...submitted, page });
      if (generation.current === id) setResult({ ...data, page });
    } catch (e) {
      if (generation.current === id) setError(e);
    } finally {
      if (generation.current === id) setLoading(false);
    }
  };

  const openFilters = async () => {
    if (!plugin) return;
    const id = ++generation.current;
    setLoading(true);
    setError(undefined);
    try {
      const inputs = await plugin.filters();
      if (generation.current !== id) return;
      setSchema(inputs);
      setFiltersOpen(true);
    } catch (e) {
      if (generation.current === id) setError(e);
    } finally {
      if (generation.current === id) setLoading(false);
    }
  };

  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <h2 className="text-lg font-semibold text-foreground">
          {search ? 'Search Novels' : 'Homepage'}
        </h2>
        {search && (
          <Input
            placeholder="Enter search term..."
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setResult(undefined);
              setError(undefined);
            }}
            onKeyDown={e => {
              if (e.key === 'Enter' && canFetch) void fetchPage(1);
            }}
            className="flex-1"
            disabled={!plugin || loading}
          />
        )}
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!plugin || loading}
            aria-pressed={!!filters}
            onClick={openFilters}
          >
            <Filter className="w-4 h-4" /> Filters
          </Button>
          <Button size="sm" disabled={!canFetch} onClick={() => fetchPage(1)}>
            {loading ? 'Loading...' : search ? 'Search' : 'Fetch'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!result?.hasNextPage || loading}
            onClick={() => result && fetchPage(result.page + 1)}
          >
            Next Page
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-6">
        {entries.map(entry => (
          <Button
            key={
              entry.type === HomepageType.Custom
                ? 'custom:' + entry.value
                : entry.type
            }
            size="sm"
            className="max-w-full"
            variant={entry === selected ? 'default' : 'outline'}
            disabled={loading}
            aria-pressed={entry === selected}
            onClick={() => {
              setSelected(entry);
              setFilters(undefined);
              void fetchPage(1, listingRequest(entry, ''));
            }}
          >
            {entry.type === HomepageType.Custom ? (
              <>
                <LabelIcon aria-hidden="true" sx={{ fontSize: 16 }} />
                <span className="truncate" title={entry.title || entry.value}>
                  {entry.title || entry.value}
                </span>
              </>
            ) : entry.type === HomepageType.Latest ? (
              <>
                <ReleaseAlertIcon />
                Latest
              </>
            ) : (
              <>
                <FavoriteIcon aria-hidden="true" sx={{ fontSize: 16 }} />
                Popular
              </>
            )}
          </Button>
        ))}
        {result && (
          <div className="ml-auto flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={loading || result.page <= 1}
              onClick={() => fetchPage(result.page - 1)}
            >
              Previous
            </Button>
            <span className="text-xs text-muted-foreground">Page</span>
            <Input
              key={result.page}
              aria-label="Jump to page"
              type="number"
              min={1}
              max={result.totalPages}
              defaultValue={result.page}
              onKeyDown={e => {
                const page = e.currentTarget.valueAsNumber;
                if (
                  e.key === 'Enter' &&
                  Number.isSafeInteger(page) &&
                  page >= 1 &&
                  page <=
                    (result.totalPages ??
                      result.page + (result.hasNextPage ? 1 : 0))
                )
                  void fetchPage(page);
              }}
              onBlur={e => {
                e.currentTarget.value = String(result.page);
              }}
              disabled={loading}
              className="w-20 h-7 text-center text-xs"
            />
            {result.totalPages && (
              <span className="text-xs text-muted-foreground">
                of {result.totalPages}
              </span>
            )}
          </div>
        )}
      </div>
      <PluginErrorAlert error={error} className="mb-6" />
      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3 lg:gap-4">
          {Array.from({ length: 12 }).map((_, index) => (
            <div key={index} className="space-y-3">
              <Skeleton className="w-full aspect-[3/4] rounded-lg" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ))}
        </div>
      ) : !result?.items.length ? (
        <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
          <div className="rounded-full bg-muted p-4 mb-4">
            <Icon className="w-8 h-8 text-muted-foreground" />
          </div>
          <h3 className="text-lg font-semibold text-foreground mb-2">
            {!plugin
              ? 'Select a plugin from the sidebar'
              : result
                ? 'No results found'
                : search
                  ? 'Enter a title or keyword to search'
                  : selected
                    ? 'Select a card or click Fetch'
                    : 'No homepage entries'}
          </h3>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3 lg:gap-4">
          {result.items.map((novel, index) => (
            <NovelCard
              key={novel.path + '-' + index}
              novel={novel}
              onParse={path => {
                setParseNovelPath(path, true);
                onNavigateToParseNovel();
              }}
            />
          ))}
        </div>
      )}
      {filtersOpen && plugin && schema && (
        <FiltersSheet
          plugin={plugin}
          schema={schema}
          values={filters ?? schema.values}
          onOpenChange={setFiltersOpen}
          apply={values => {
            setFiltersOpen(false);
            if (!Object.keys(values).length) return;
            setSelected(undefined);
            setFilters(values);
            void fetchPage(1, listingRequest(selected, query, values));
          }}
        />
      )}
    </Card>
  );
}
