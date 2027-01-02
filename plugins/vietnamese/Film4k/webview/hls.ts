const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const TEXT_URL_RE = /\.(m3u8|m3u|vtt|srt)(\?|$)/i;
const STREAM_INF_RE = /^#EXT-X-STREAM-INF:/;
const AUDIO_MEDIA_RE = /^#EXT-X-MEDIA:.*\bTYPE=AUDIO\b/;
const SUBTITLE_MEDIA_RE = /^#EXT-X-MEDIA:.*\bTYPE=SUBTITLES\b/;

/**
 * Film4k wraps fMP4 init and media segments inside PNG containers:
 * either inside a custom `raWa` chunk, or appended immediately after `IEND`.
 */
export function stripPngWrapper(buffer: ArrayBuffer): ArrayBuffer {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < PNG_SIGNATURE.length) return buffer;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return buffer;
  }

  const view = new DataView(buffer);
  let offset = PNG_SIGNATURE.length;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const b0 = bytes[offset + 4];
    const b1 = bytes[offset + 5];
    const b2 = bytes[offset + 6];
    const b3 = bytes[offset + 7];

    // Custom chunk "raWa" (0x72 0x61 0x57 0x61)
    if (b0 === 0x72 && b1 === 0x61 && b2 === 0x57 && b3 === 0x61) {
      const start = offset + 8;
      return start + length <= bytes.length
        ? buffer.slice(start, start + length)
        : buffer;
    }

    if (offset + 12 > bytes.length) return buffer;
    const next = offset + 12 + length;
    if (next > bytes.length) return buffer;

    // Standard PNG terminator "IEND" (0x49 0x45 0x4e 0x44) — media bytes follow
    if (b0 === 0x49 && b1 === 0x45 && b2 === 0x4e && b3 === 0x44) {
      return next < bytes.length ? buffer.slice(next) : buffer;
    }

    offset = next;
  }
  return buffer;
}

function parseAttributes(line: string): Record<string, string> {
  const colon = line.indexOf(':');
  const body = colon >= 0 ? line.slice(colon + 1) : line;
  const attrs: Record<string, string> = {};
  const re = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(body)) !== null) {
    attrs[match[1]] = match[3] !== undefined ? match[3] : match[2];
  }
  return attrs;
}

function setAttribute(line: string, key: string, value: string): string {
  const re = new RegExp(`(^|,)${key}=("[^"]*"|[^,]*)`);
  return re.test(line)
    ? line.replace(re, `$1${key}=${value}`)
    : `${line},${key}=${value}`;
}

function filterStereoStreamVariants(lines: string[]): string[] {
  type Variant = {
    infIndex: number;
    uriIndex: number;
    uri: string;
    codecs: string;
    audioGroup: string;
  };
  const variants: Variant[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!STREAM_INF_RE.test(lines[i])) continue;
    const uriIndex = i + 1;
    const uri = (lines[uriIndex] || '').trim();
    if (!uri || uri.startsWith('#')) continue;
    const attrs = parseAttributes(lines[i]);
    variants.push({
      infIndex: i,
      uriIndex,
      uri,
      codecs: attrs.CODECS || '',
      audioGroup: attrs.AUDIO || '',
    });
  }
  if (!variants.length) return lines;

  const urisWithAac = new Set(
    variants.filter(v => /(^|,)\s*mp4a\./i.test(v.codecs)).map(v => v.uri),
  );
  if (!urisWithAac.size) return lines;

  const dropIndices = new Set<number>();
  const keptAudioGroups = new Set<string>();
  for (const v of variants) {
    const isSurroundOnly =
      /(^|,)\s*(ec-3|ac-3|ac-4)/i.test(v.codecs) &&
      !/(^|,)\s*mp4a\./i.test(v.codecs);
    if (isSurroundOnly && urisWithAac.has(v.uri)) {
      dropIndices.add(v.infIndex);
      dropIndices.add(v.uriIndex);
    } else if (v.audioGroup) {
      keptAudioGroups.add(v.audioGroup);
    }
  }
  if (!dropIndices.size) return lines;

  return lines.filter((line, index) => {
    if (dropIndices.has(index)) return false;
    if (AUDIO_MEDIA_RE.test(line)) {
      const groupId = parseAttributes(line)['GROUP-ID'] || '';
      if (groupId && !keptAudioGroups.has(groupId)) return false;
    }
    return true;
  });
}

function reorderAudioForMse(lines: string[]): string[] {
  const aacAudioGroups = new Set<string>();
  for (const line of lines) {
    if (!STREAM_INF_RE.test(line)) continue;
    const attrs = parseAttributes(line);
    if (attrs.AUDIO && /(^|,)\s*mp4a\./i.test(attrs.CODECS || '')) {
      aacAudioGroups.add(attrs.AUDIO);
    }
  }
  if (!aacAudioGroups.size) return lines;

  type AudioTrack = {
    index: number;
    line: string;
    attrs: Record<string, string>;
    channels: number;
  };
  const byGroup = new Map<string, AudioTrack[]>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!AUDIO_MEDIA_RE.test(line)) continue;
    const attrs = parseAttributes(line);
    const groupId = attrs['GROUP-ID'] || '';
    if (!aacAudioGroups.has(groupId)) continue;
    const channels = Number.parseInt(attrs.CHANNELS || '2', 10) || 2;
    const group = byGroup.get(groupId) || [];
    group.push({ index: i, line, attrs, channels });
    byGroup.set(groupId, group);
  }

  const replacements = new Map<number, string | null>();
  for (const tracks of byGroup.values()) {
    const stereo = tracks.filter(t => t.channels <= 2);
    const surround = tracks.filter(t => t.channels > 2);
    if (!surround.length) continue;

    const langOf = (t: AudioTrack) => (t.attrs.LANGUAGE || '').toLowerCase();
    const keptSurround: AudioTrack[] = [];
    for (const track of surround) {
      const hasStereoSameLang = stereo.some(s => langOf(s) === langOf(track));
      if (track.channels > 6 && hasStereoSameLang) continue;
      keptSurround.push(track);
    }
    const ordered = [
      ...stereo.map(t => t.line),
      ...keptSurround.map(t =>
        setAttribute(setAttribute(t.line, 'DEFAULT', 'NO'), 'AUTOSELECT', 'NO'),
      ),
    ];
    tracks.forEach((track, idx) => {
      replacements.set(track.index, idx < ordered.length ? ordered[idx] : null);
    });
  }

  if (!replacements.size) return lines;
  const output: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!replacements.has(i)) {
      output.push(lines[i]);
      continue;
    }
    const replacement = replacements.get(i);
    if (replacement !== null && replacement !== undefined) {
      output.push(replacement);
    }
  }
  return output;
}

function enableVietnameseSubtitleDefault(lines: string[]): string[] {
  const subIndices: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!SUBTITLE_MEDIA_RE.test(lines[i])) continue;
    const attrs = parseAttributes(lines[i]);
    if ((attrs.DEFAULT || '').toUpperCase() === 'YES') return lines;
    subIndices.push(i);
  }
  if (!subIndices.length) return lines;

  const viIndex = subIndices.find(idx => {
    const attrs = parseAttributes(lines[idx]);
    const lang = (attrs.LANGUAGE || '').toLowerCase();
    const name = (attrs.NAME || '').toLowerCase();
    return (
      lang === 'vi' ||
      lang === 'vie' ||
      lang.startsWith('vi-') ||
      /viet|tiếng việt/.test(name)
    );
  });
  if (viIndex === undefined) return lines;

  const next = lines.slice();
  next[viIndex] = setAttribute(
    setAttribute(next[viIndex], 'DEFAULT', 'YES'),
    'AUTOSELECT',
    'YES',
  );
  return next;
}

export function transformMasterPlaylist(
  text: string,
  options: { stereoOnly: boolean; autoViSub: boolean },
): string {
  if (!text.includes('#EXT-X-STREAM-INF')) return text;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let lines = text.split(/\r?\n/);
  if (options.stereoOnly) {
    lines = filterStereoStreamVariants(lines);
  }
  lines = reorderAudioForMse(lines);
  if (options.autoViSub) {
    lines = enableVietnameseSubtitleDefault(lines);
  }
  return lines.join(eol);
}

export function isTextRequest(url: string, context: unknown): boolean {
  const ctx = context as { responseType?: string; type?: string } | undefined;
  if (ctx?.responseType === 'text') return true;
  if (ctx?.responseType === 'arraybuffer' || ctx?.responseType === 'json') {
    return false;
  }
  const type = String(ctx?.type || '');
  if (
    type === 'manifest' ||
    type === 'level' ||
    type === 'audioTrack' ||
    type === 'subtitleTrack'
  ) {
    return true;
  }
  return TEXT_URL_RE.test(String(url || ''));
}
