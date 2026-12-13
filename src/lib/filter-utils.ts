import {
  type Exclusions,
  type HomepageAction,
  type HomepageEntry,
  HomepageType,
  type Option,
  type Values,
} from '@nekori/api/plugin';

type ListingRequest =
  | { action: HomepageAction }
  | { query: string; filters?: Values };

/** Apply always searches, even from a card and without a keyword. */
export function listingRequest(
  entry: HomepageEntry | undefined,
  query: string,
  filters?: Values,
): ListingRequest | undefined {
  if (filters && Object.keys(filters).length)
    return { query: query.trim() ? query : '', filters };
  if (query.trim()) return { query };
  if (!entry) return;
  return {
    action:
      entry.type === HomepageType.Custom
        ? { type: entry.type, value: entry.value }
        : { type: entry.type },
  };
}

/** Split pasted/submitted MultiText input on newlines only so commas stay literal. */
export const addMultiTextValues = (
  current: readonly string[],
  raw: string,
): string[] => {
  const seen = new Set(current);
  const next = [...current];
  for (const part of raw.split(/\r?\n/)) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    next.push(trimmed);
  }
  return next;
};

// Search is local to one option group; keep active choices visible in their original order.
export function visibleGroupOptions(
  options: readonly Option[],
  value: readonly string[] | Exclusions,
  query: string,
) {
  const needle = query.trim().toLowerCase();
  if (!needle) return options;
  const active =
    'include' in value ? [...value.include, ...value.exclude] : value;
  return options.filter(
    option =>
      active.includes(option.value) ||
      option.label.toLowerCase().includes(needle),
  );
}
