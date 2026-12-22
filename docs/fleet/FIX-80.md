- **FIX-80-F1** · Import 10,000 recent gifts. While it's working, record one gift by hand. Its draft appears within a minute.
- **FIX-80-F2** · During the same import, open Home. The five is there.
- **FIX-80-F3** · Erase a test donor. Home's five is back within two minutes, and the erased name is nowhere on it.
- **FIX-80-F4** · Undo the import. The queue is empty within five minutes.

# FIX-80 · For the fleet

**The rule, said once:** a gift entered today gets its thank-you draft within a minute and Home keeps its five, even while an import's thousands of jobs are still running.

**Which checks write.** F1 to F4 write (an import, a gift, an erasure, an undo). Walk org_stagewalk only, never the demo. Erase a donor the walk made, never a seeded one.

**What to read while it runs.** `/status` says "Thank-you drafts are slow" only when a draft for a gift entered by hand or a live payment has waited more than ten minutes; an import's own drafts never set it. A gift whose draft has waited more than two minutes says "Draft on its way, queued N minutes ago" under Thank-yous on its person's Emails tab and in Communications. While Home's Insights are rebuilt after an erasure, Home says they are being prepared and Drift shows no number (never 0).
