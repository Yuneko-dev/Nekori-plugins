export let playerContainer: HTMLElement | null = null;

export function initUtils(container: HTMLElement) {
  playerContainer = container;
}

export function debugLog(msg: string) {
  window.nekori!.player!.log(msg);
}

export function showError(msg: string) {
  debugLog('ERROR: ' + msg);
}

export function escapeAttr(s: string) {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}
