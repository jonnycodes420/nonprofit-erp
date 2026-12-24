// client/src/lib/askProse.js · its own file, so only a screen that asks downloads it (page-budget).
import { askClaude } from "../components/shared";
import { errorMessage } from "./domainError";

// FIX-89 item 1: a model's paragraphs are checked whole before any of them is shown (shared/suggestionGuard.js checkedProse),
// so nothing streams to the screen. Throws nothing: a failure is a sentence.
export async function askProse(system, user) {
  let full = "";
  try { await askClaude(`${system} Write plain sentences with no markdown. Use only the figures and dates given; never add one.`, user, t => { full = t; }); }
  catch (e) { return errorMessage(e, "Suggestions aren't available right now."); }
  const { checkedProse, leftOutWords } = await import("../../../shared/suggestionGuard.js");
  const c = checkedProse(full, user);
  return [c.text || "Nothing Steward could check came back. Try again.", leftOutWords(c.left)].filter(Boolean).join("\n\n");
}
