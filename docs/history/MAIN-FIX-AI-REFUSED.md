# MAIN-FIX-AI-REFUSED · when the AI provider refuses, nobody is signed out (31 Dec)

**What was seen.** From 142afbb3 on, staging's walk failed with 429s and Atlas could not be judged. No merge caused it.
The AI provider had begun refusing staging's key (401). `/ai/stream` has no other path, so the SDK's error reached the
error handler, whose body-parser branch (FIX-44) takes any error with a `type` and a 4xx `status`. The SDK's error has
both, so the browser was sent the provider's own 401 with "That request body could not be read." The browser reads a 401
as a dead session: it went to the sign-in page, came back, and the donor's page asked again, about three times a second,
until the person's request limit (6,000 in 15 minutes) ran out. Reproduced here with a provider that answers 401: one
donor page made 1,219 requests in 18 seconds before, 13 after.

**What is true now.** Any refusal by the provider, or no answer from it, that reaches the handler is a 503
`ai_unavailable` (reason `ai_refused`), logged as an error with the route. The body-parser branch takes only the errors
http-errors marks with `expose`. It is in the handler, not in one route, so every AI call is covered; `/ai/stream` and
`/ai/column-map` were the two that passed the status on. The voice memo's transcription already answered its own 502.

**The check.** `tests/fix12-ai-switch.test.js` §4 asks all twelve AI routes with a provider that answers 401, 400 and
429: six failures before, none after. A body that is not JSON is still a 400.

Left for a person: staging needs a key the provider accepts, or Atlas's own check stays "not judged".

**Also here, a test red by chance.** `fix135-admin-yes` §25 (and §19) "two records of one person merged" expects the mail
at the twin's address, because a merge keeps the newer record's. The two were saved one after the other, and when both
landed in one millisecond the kept record's own address won. Forced to one instant: both sections red, word for word. The
twin is now an hour newer. Steward's merge was right each time, and the yes covered the person either way.
