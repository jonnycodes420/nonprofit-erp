## PRODUCTS-1 · Six products on one shared core: the map and the rule (2026-12-16)

Jonathan, 14 Dec: "What makes Steward so special is it learns from itself, and every bit of it learns from the rest to curate the best data." And: separate it "so we can work on more stuff at once." Both hold only if the boundaries are on code, never on data. This build drew them and moved nothing.

Choices and why:
- **Core's tables count too.** A product naming `donors` in its own SQL is a crossing, because the rule is that it reads a person through Core's functions. That makes the first baseline large (`donors` and `gifts` lead it). Counting only the other products' tables would have left every product with its own reading of a person, which is how two screens come to disagree.
- **A product may import Core; Core may not import a product.** Core calling a product is how a gift came to know about nine other things. Those become signals.
- **The baseline is keyed by file and target**, so a file can't trade an old crossing for a new one. A table's key doesn't name a path, and neither does an import's, so MOVE-PROGRAMS moves files without touching the files that read them; `--update --moved` hands a moved file's keys over.
- **Files that only mount** (the boot steps, `routes/crm.js`, the app shell) import every product. Their imports don't count; their SQL does.
- **Judgement calls on ownership.** Reports and the figures are Core's. The sales desk on /ops and the order a customer signs are Money's (Steward's own billing). Setting up an org is Core's, but checking its file against the old system is Imports'. Campaigns are Outreach's. The mail gate is Outreach's today and moves to Core, because every product sends through it. To change one, edit `docs/architecture/products.json`.
- **What the inventory found.** The outbox has two events. `gift.recorded` says what happened; `donor.changed` says only that someone did. A merge, an erasure, a thank-you, an opened email, an event sign-up, a grant award and a membership lapse announce nothing of their own. The after-change step's `DOORS` list is also behind the doors that call it. Both are SIGNALS-1's.
