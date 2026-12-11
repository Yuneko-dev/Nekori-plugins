void (async () => {
  const reader = window.nekori;
  if (!reader) return;
  await reader.ready;
  const serialized = document.querySelector<HTMLMetaElement>(
    'meta[name="anidoki-subtitles"]',
  )?.content;
  if (serialized && reader.player)
    await reader.player.addSubtitles(JSON.parse(serialized));
})().catch(error => window.nekori?.error(String(error)));
