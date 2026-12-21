# ERASE-3 · For the fleet

**The rule, said once:** every erasure leaves one permanent record with no personal details in it. Privacy lists them all with
one line, the count of erased people and the money they gave (Finance's erased line, the same figure), and each record downloads
as a one-page certificate whose total is the row's to the cent. Steward never sends the certificate.

**Surfaces changed:**
- **Settings → Privacy → "Erased at a person's request":** the line ("14 people erased. $233.00 they gave stays on file with no
  name, on Finance's erased line and in no total."), then one row per record: number, date, who erased (name and role), who asked,
  what was kept and removed, **Download certificate** and **Copy as text** (admins).
- **Settings → Trash:** the same line, and that erased people are not in the trash.
- **The profile's More → Erase this person:** a required "Who asked for this?" choice. The answer names the record number.
- **Atlas:** "How many people have we erased?" and "Show me the erasure for ER-2026-0001".
- **Help → Export or erase a donor:** the record and the certificate.

**Fleet checks:**
- **ERASE-3-F1:** Privacy shows the erased line matching Finance's erased line, and one row per erasure. Trash shows the same line.
  On staging the rows appear for older erasures once Jonathan runs the backfill (docs/needs-jonathan/ERASE-3.md); until then
  Privacy says how many were erased before records were kept.
- **ERASE-3-F2:** Download a certificate. Right: it names the org's legal name, the record number and date, what went and what
  stayed, and no personal details, and its total matches the row.
- **ERASE-3-F3 (needs a write: org_stagewalk):** make a made-up person with a gift, a note and a task, then More → Erase, pick who
  asked, type ERASE. Right: a new record with the right counts, and the person appears nowhere else.
- **ERASE-3-F4:** Ask Atlas "How many people have we erased?". Right: the same count and money as Privacy.

**Off the happy path:** ask Atlas "Show me the erasure for ER-2026-9999". Right: it says there is no such record.
