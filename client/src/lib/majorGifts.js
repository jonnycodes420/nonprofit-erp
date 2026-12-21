// PROSPECT-1 — who may see Room to give, screening results and prospect
// briefs: admins, and staff with the major gifts permission. The SERVER is the
// boundary (every route 403s without it); this only decides what to draw, so
// a person without the permission never sees an empty card or a refusal.
//
// The GET /me read is lib/majorGiftsAccess.js, shared by every caller.
import { useEffect, useState } from "react";
import { apiWriteFile } from "../api";
import { downloadFile } from "./downloadFile";   // HOUSE-2: it always says what happened

// The one GET /me read lives in lib/majorGiftsAccess.js (ASKS-1: the shell
// imports it, and this module stays off Home's first look).
import { loadCanMajorGifts, knownCanMajorGifts, useMajorGiftsAccess } from "./majorGiftsAccess";
export { loadCanMajorGifts, useMajorGiftsAccess };

// null while GET /me has not said (falsy, so every "if (can)" reads it as no), then true or false.
export function useCanMajorGifts() {
  const [can, setCan] = useState(knownCanMajorGifts);
  useEffect(() => { let live = true; loadCanMajorGifts().then(v => live && setCan(v)); return () => { live = false; }; }, []);
  return can;
}

// A POST that answers with a file (the screening file): fetched with the
// session and saved from the bytes.
export function postDownload(path, body, fallbackName) {
  // FRESH-5: through api.js's write path, so the write announces what it changed
  return downloadFile(null, fallbackName || "file.csv", { named: true, request: () => apiWriteFile(path, { body: JSON.stringify(body || {}) }) });
}

export const ROOM_LABEL = { strong: "Strong", some: "Some", unknown: "Not yet known" };

// "$25,000" from cents, whole dollars when there are no cents.
export function dollarsOf(cents) {
  if (cents == null) return "";
  const c = Math.round(Number(cents) || 0);
  return "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
}
export function rangeOf(lo, hi) {
  if (lo == null && hi == null) return "";
  if (lo != null && hi != null && lo !== hi) return `${dollarsOf(lo)} to ${dollarsOf(hi)}`;
  return dollarsOf(lo != null ? lo : hi);
}
export function dateWords(d) {
  if (!d) return "";
  const s = String(d).slice(0, 10);
  const t = Date.parse(s + "T12:00:00Z");
  if (!Number.isFinite(t)) return s;
  return new Date(t).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

// ACCESS-4: Fundraising's sections a person sees. Major gifts (At a glance, Proposals) reads the pipeline, which
// is for admins and staff with the Major gifts tick; the server refuses it to anyone else (server/auth/roleRules.js).
export function useMajorGiftsSections(sections) {
  const can = useCanMajorGifts();
  const shown = sections.filter(x => x.id !== "majorgifts" || can);
  shown.waiting = can === null;   // FIX-74 item 1: a screen opened on Major gifts waits for the answer, not on the first section
  return shown;
}
