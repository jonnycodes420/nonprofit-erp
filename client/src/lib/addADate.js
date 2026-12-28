// lib/addADate.js · FIX-116. "ADD A DATE" LEAVES THE JOURNEY FOR SETTINGS AND
// COMES BACK TO IT. What she had typed in the journey waits in this tab only
// (sessionStorage), the add-field form in Settings opens already set to a date,
// and saving it brings her back with the new date picked. Cancel comes back too.
import { flushSync } from "react-dom";

const KEY = "steward.journey.addDate";
export const ADD_DATE = "add-date";
const read = () => { try { return JSON.parse(window.sessionStorage.getItem(KEY) || "null"); } catch { return null; } };
const write = v => { try { if (v) window.sessionStorage.setItem(KEY, JSON.stringify(v)); else window.sessionStorage.removeItem(KEY); } catch { /* the trip still works, without what she typed */ } };

// App opens it, as any link does. The dialog it was pressed in closes first: what she typed is kept, so nothing is lost by leaving.
const go = (tab, opts, close) => { if (close) flushSync(close); window.dispatchEvent(new CustomEvent("steward:go", { detail: { tab, opts } })); };

// Journeys: keep what is on screen, and go.
export function leaveToAddDate(waiting, close) {
  write(waiting);
  go("settings", { section: "customization", focus: ADD_DATE, back: "journeys" }, close);
}
// Settings: go back, with the date just made (none on Cancel).
export function backFromAddDate(field, close) {
  const w = read();
  if (w && field && field.id) write({ ...w, fieldId: field.id });
  go("journeys", { ...(w && w.openId ? { journeyId: w.openId } : {}), from: ADD_DATE }, close);
}
// Journeys again: what was waiting, once, the new date already in its settings.
export function takeWaiting() {
  const w = read();
  write(null);
  if (!w || new URLSearchParams(window.location.search).get("from") !== ADD_DATE) return null;
  const pick = m => (m && w.fieldId ? { ...m, trigger: "field_date", triggerFilters: { ...(m.triggerFilters || {}), fieldId: w.fieldId } } : m);
  return { ...w, meta: pick(w.meta), createDraft: pick(w.createDraft) };
}
