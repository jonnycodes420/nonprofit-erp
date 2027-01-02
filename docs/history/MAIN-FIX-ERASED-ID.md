# MAIN-FIX-ERASED-ID: a random id read as a phone number (2026-12-29)

`fix71` went red on main at 77a25715 and passed on its retry: "an erased person's old and new values are gone". Nothing was left behind.
The check looks for `0281`, the end of a made-up phone number, in the whole answer, and that run's audit line had the id
`al_c8e31d7e3020281e59b4`, which holds it by chance.

**What changed.** The check takes Steward's own ids (a prefix and 16 or more hex characters) out before it looks, and a red now names what it found.
Everything else in the answer is still searched.

**Shown able to fail.** With the erasure keeping `person_changes`, it is red and names "Duluth".
