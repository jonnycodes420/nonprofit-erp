// LOGO-1 · Safari in Dark mode draws a white plate behind a tab icon it finds too dark, and the green tile is one: it got a
// white rim no file of ours holds. There, and nowhere else, the tab shows the same house the other way round, green on
// cream. Safari reads the icon links once, as the page finishes loading, so this runs with the entry's code, before that.
// Every other browser, and Safari in Light mode, keeps the green tile.
export const DARK_TAB_ICON = "/favicon-safari-dark.png";

export function installSafariTabIcon(win = typeof window === "undefined" ? null : window) {
  if (!win || !/^Apple/.test(win.navigator.vendor || "") || /CriOS|FxiOS|EdgiOS/.test(win.navigator.userAgent)) return;
  if (!win.matchMedia || !win.matchMedia("(prefers-color-scheme: dark)").matches) return;
  const [first, ...rest] = win.document.querySelectorAll('link[rel="icon"]');
  if (!first) return;
  rest.forEach(l => l.remove());
  first.type = "image/png";
  first.setAttribute("sizes", "64x64");
  first.href = DARK_TAB_ICON;
}
