// lib/pageVars.js · A PAGE'S OWN THEME, AS THE CSS IT DRAWS WITH. Moved out of pages/VolunteerPage.jsx, unchanged, so the
// page editor, which needs only these two, no longer downloads the whole volunteer page to open a giving page.
import { pageThemeVars, resolvePageTheme } from "../../../shared/pageTheme.js";
import { THEME_DEFAULTS, TYPE_PAIRINGS } from "./portalTheme";

// The page's own theme over the brand: the CSS a page and the editor's
// preview of it both draw with.
export function pageVarsFor(theme, pageTheme) {
  const brand = { primary: (theme && theme.primary) || THEME_DEFAULTS.primary, button: theme && theme.buttonColor };
  const r = resolvePageTheme(brand, pageTheme);
  const dark = r.sections === "dark";
  return {
    ...pageThemeVars(brand, pageTheme, TYPE_PAIRINGS),
    ...(dark ? { "--pt-bg": "#0F1A12", "--pt-card-bg": "rgba(255,255,255,0.06)", "--pt-hair": "rgba(255,255,255,0.16)", "--pt-muted": "rgba(255,255,255,0.78)", "--pt-track": "rgba(255,255,255,0.16)",
      "--pt-card-border": "1px solid rgba(255,255,255,0.16)", "--pt-accent-text": r.accent } : { "--pt-accent-text": r.accent }),
  };
}
export const PAGE_BUTTON_CSS = `
.pg-themed button[type=submit], .pg-themed .pt-btn { border-radius: var(--pt-button-radius, 10px) !important; }
.pg-themed.pg-btn-outline button[type=submit], .pg-themed.pg-btn-outline .pt-btn { background: transparent !important; color: var(--pt-accent-text, var(--pt-button)) !important; border: 2px solid var(--pt-button) !important; }
.pg-themed.pg-dark { color: #FFFFFF; }
.pg-themed.pg-dark a { color: #FFFFFF; }
`;
