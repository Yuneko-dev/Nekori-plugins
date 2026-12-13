import type { DevEntry } from '@/lib/v3-host';

const indexes = import.meta.glob<DevEntry[]>('/.js/entries.json', {
  eager: true,
  import: 'default',
});
const bundles = import.meta.glob<string>('/.js/plugins/*/*.js', {
  query: '?raw',
  import: 'default',
});

export async function readBundle(entry: DevEntry): Promise<string> {
  // Vite may omit the root slash for dot-prefixed directories on Windows.
  const read = bundles[entry.entry] ?? bundles[entry.entry.slice(1)];
  if (!read) throw new Error('Compiled plugin missing: ' + entry.entry);
  return read();
}

const plugins = Object.values(indexes)[0] ?? [];
export default plugins;
