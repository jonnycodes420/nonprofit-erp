// server/db/changes/2027-01-01-fix283d.js · FIX-283. THE SAME RULE FOR A GIFT'S ROW IN QUICKBOOKS (FIX-296, part 2).
//
// Its own file, because the columns it reads come from 2026-12-30-fix296-2.js, which runs after the other three. The row stays, so
// nothing is sent twice; the customer's name on it isn't kept. Functions: 2026-12-30-fix283.js.
exports.run = async db => {
  await db.query(`CREATE OR REPLACE TRIGGER trg_erased_saves_nothing
    BEFORE INSERT OR UPDATE OF sent_donor_id, sent_customer, ask_customer ON gift_bookkeeping_syncs FOR EACH ROW
    EXECUTE FUNCTION steward_erased_named('blank', 'sent_donor_id', '{"sent_customer":null,"ask_customer":null}')`);
};
