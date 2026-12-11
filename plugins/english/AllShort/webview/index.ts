void (async () => {
  const reader = window.nekori;
  if (!reader) return;
  await reader.ready;
  const serialized = document.querySelector<HTMLMetaElement>(
    'meta[name="allshort-subtitles"]',
  )?.content;
  if (!serialized || !reader.player) return;
  await reader.player.addSubtitles(JSON.parse(serialized));
})().catch(error => window.nekori?.error(String(error)));
