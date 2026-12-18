export function initWindow() {
  document.querySelectorAll('.win-controls button').forEach((b) => (b.tabIndex = -1));
  const tauri = window.__TAURI__;
  const win = tauri?.window?.getCurrentWindow?.();
  const bind = (id, fn) => document.getElementById(id).addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  if (/Mac/.test(navigator.platform || navigator.userAgent)) {
    document.documentElement.classList.add('mac');
    if (win) return;
  }
  if (!win) {
    document.querySelector('.win-controls').style.opacity = '.35';
    return;
  }
  bind('winMin', () => win.minimize());
  bind('winMax', () => win.toggleMaximize());
  bind('winClose', () => { window.dispatchEvent(new Event('neurone-flush')); win.close(); });
}
