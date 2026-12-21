# ERASE-3 · Every erasure leaves a record the org can show: who asked, who erased, when, what went and what stayed, with a certificate to send (20 Dec 2026)

ERASE-2 made the erased person appear nowhere. Jarvis's night of 19 to 20 Dec (Bug 18, Waves 21, 54, 201, 202) found the other
half missing: when a donor asks "did you do it?", Privacy had export and delete and nothing to show, and Trash printed no erased
figure at all. This build adds the proof without bringing the person back.

- **One record per erasure, written in the erasure's own transaction** (`server/erasure/records.js`, table `erasure_records`).
  It is numbered per org and year (ER-2026-0001) and is append-only to the application by a trigger, as the audit log is.
- **Who asked is a choice, never words.** The brief's planted defect was the record copying the person's name into "who
  asked". A free-text box would invite exactly that, so who asked is one of seven choices. The route refuses anything else and
  the table's CHECK refuses it again.
- **The counts are what the erasure's own deletes took**, not a second read. A second read of Outreach's tables from Core
  crossed products (arch-check). It also undercounted tasks: deleting a Thread step takes its mirrored task with it
  (`trg_thread_task_sync`), so `DELETE FROM tasks` ran after `threads` and never saw it. Tasks now go first; the same rows go.
- **The gifts kept are Finance's erased rule for one person** (`allGifts.erasedOf`), so the records foot to the line.
- **Privacy's line is two existing figures:** the people count (erased, not trashed) and Finance's erased money
  (`allGifts`), never re-added. The brief's draft wording said the money "still counts"; since FIX-66 it is in no total, so the
  line says it stays on file with no name, on Finance's erased line and in no total.
- **Erasures from before** get a record from `scripts/ops/erase3-backfill.js`, marked "Recorded after the fact". It writes the
  gifts it can still see; every other count is unknown and is said that way, never as 0.
- **The certificate** is one page in the org's band colour and logo, holding the legal name, the number and day, what went and
  what stayed, and who did it. Steward never sends it: staff download it or copy its text.
