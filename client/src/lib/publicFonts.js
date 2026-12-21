// lib/publicFonts.js · FIX-74 item 4. THE TYPEFACES OF EVERY PUBLIC PAGE, IN ONE STYLESHEET, ASKED FOR FIRST.
//
// A giving page on a slow phone used to ask for its typefaces twice and late: the page drew the one form's
// stylesheet (DM Sans and DM Serif Display) once its code had run, and then a look asked for its own (Lora,
// Crimson Text) a trip later. give.html now asks for this one sheet itself, beside the page's code, and a page
// drawn there adds no sheet of its own. In the app (the editors' previews) nothing asked for it, so each page
// adds its own. The sheet goes into <head>, never into the page's markup, so the editor's preview and the live
// page draw the same markup (give3 §7). A typeface's files download only when a word on the page uses it.
import { useEffect } from "react";

export const PUBLIC_FONTS_HREF = "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=DM+Serif+Display:ital@0;1&family=Lora:ital,wght@0,400;0,500;0,600;1,400;1,500&family=Crimson+Text:ital,wght@0,400;0,600;1,400&display=swap";

// The page's own sheet, unless give.html has already asked for every typeface or the sheet is already there.
export function FontSheet({ href }) {
  useEffect(() => {
    if (!href || document.querySelector("link[data-public-fonts]")) return;
    if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.getAttribute("href") === href)) return;
    const l = document.createElement("link");
    l.rel = "stylesheet"; l.href = href;
    document.head.appendChild(l);
  }, [href]);
  return null;
}
