// FIX-116 · the date a running reminder started from.
//
// A journey that starts from a date the organization keeps on its people
// ("Pledge visit") has to notice when that date moves. The plan keeps what it
// started from: { fieldId, value, date, every }. The event key alone can't say
// it: for "every year" it holds only the year, and a start by hand may have none.
exports.run = async (db) => {
  await db.query("ALTER TABLE cultivation_plans ADD COLUMN IF NOT EXISTS field_date JSONB");
};
