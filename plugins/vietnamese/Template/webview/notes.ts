export function toggleNote(event: Event) {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest('.sample [data-sample-toggle]');
  const note = button?.nextElementSibling;
  if (note instanceof HTMLElement && note.tagName === 'ASIDE')
    note.hidden = !note.hidden;
}
