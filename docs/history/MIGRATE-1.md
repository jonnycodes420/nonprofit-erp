# MIGRATE-1 · The signed verification sheet (17 Dec 2026)

The check page said where every dollar of one file went. A director asks about the whole move, against a number her old
system printed. This build sets the two beside each other and lets her sign it.

- **The file's rows are kept now.** Nothing stored said what a file row was once it was imported, only the gift it became, so
  "from your export file" would have been Steward re-reading its own gifts. `import_file_rows` is written in the import's own
  transaction, each row with what it became or why it didn't.
- **One rule makes the parts add up.** Each row says what the old number holds because of it and what Steward holds because
  of it. Where the two differ, the row goes to one named group. Not explained is the printed number less everything the rows
  account for, so a reason left out makes it grow by exactly that much. The test drops one and checks the amount.
- **Reports don't say what they count.** Whether a summary takes refunds off, or counts a soft credit, changes the answer, so
  each is a statement under the report that she can correct. The page says what would change. It never picks the
  setting that makes the number tie.
- **The signed copy is never changed.** A trigger refuses an UPDATE. "Changed since signed" is worked out when the sheet is
  read, by comparing each gift to its state at signing; nothing has to remember to mark it.
- **The demo's sheet adds no gift.** Gifts Harborlight already had are named as the import's, so no other figure moved.
- Walking it found: a by-fund report refused for having no dates, cents dropped from whole dollars, and PDF headings printed
  over the first row.
- **Found on staging, after the merge.** An import from before this build had 10,002 of its gifts deleted since. With no kept rows
  the sheet called their $2.3 million "Not explained". It is "Changed in Steward since the import" now, with a row that says how many
  gifts and that Steward can't say which. Local runs had only tried an older import nobody had touched.
- **Also from that walk.** The signed PDF said "build not recorded" on staging: a deploy stamps `.build-sha`, and the sheet read only
  environment variables. It takes the server's own build now, the one /health reports. The page was 6px wider than a phone.
