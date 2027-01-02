// server/erasure/sealedWords.js · FIX-241. THE SAME WORDS IN SOMEBODY ELSE'S SEALED EMAIL.
//
// The text of a synced email is sealed (server/mail/sealedMail.js), so the database can't look for a name in it. Each one on somebody
// else's record is opened here, and one that names them is sealed again without it. A page at a time: the text is in memory for a moment
// and is written nowhere. `SEALED` is sealedMail.js, handed in. One whose key isn't on this server can't be opened by anybody, and stays as it is.
"use strict";
const PAGE = 500;

async function swapSealed(step, orgId, ids, f, SEALED) {
  let after = "", changed = 0;
  for (;;) {
    const { rows } = await step("SELECT id, body_sealed FROM interactions WHERE org_id = $1 AND id > $2 AND body_sealed IS NOT NULL AND (donor_id IS NULL OR donor_id <> ALL($3::text[])) ORDER BY id LIMIT " + PAGE, [orgId, after, ids]);
    const out = [];
    for (const r of rows) {
      const aad = SEALED.interactionAad(orgId, r.id);
      let was; try { was = SEALED.openText(r.body_sealed, { aad }); } catch { continue; }
      if (!f.near(was)) continue;
      const now = f.swap(was);
      if (now !== was) { const s = SEALED.sealText(now, { aad }); out.push({ id: r.id, body: s.envelope, key: s.keyId }); }
    }
    if (out.length) changed += (await step(`UPDATE interactions i SET body_sealed = x.body, body_key_id = x.key FROM jsonb_to_recordset($2::jsonb) AS x(id text, body text, key text) WHERE i.org_id = $1 AND i.id = x.id`, [orgId, JSON.stringify(out)])).rowCount || 0;
    if (rows.length < PAGE) return changed;
    after = rows[rows.length - 1].id;
  }
}
module.exports = { swapSealed };
