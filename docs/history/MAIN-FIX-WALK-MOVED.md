# MAIN-FIX-WALK-MOVED · A staging walk counts only for the version it walked

29 December. Since main's waiting versions step out of line (PR 1088), staging moves several times an hour, and a walk can wait
longer for its machine than its version stays on staging. 6d02da62's walk began at 10:47 AM ET, 17 minutes after staging had
gone on to eaca61d3. It opened the newer version, used 81 of the hour's questions to Atlas, and wrote its green on the older one.

- **It steps out.** If staging already serves a newer version when the walk starts, it does nothing more and writes "Not walked".
- **It looks again.** A green walk that staging moved on from while it ran is "Not judged". A red one stays red. When staging serves another
  version and GitHub can't say which is newer, a green one isn't kept either.
- **Never green.** Both are the status `error`. Ship took only `success` before and still does, and only for the version staging serves.
- **Doubt walks.** No answer from staging or GitHub, or an older server under a new frontend (the overnight window): it walks as before.
