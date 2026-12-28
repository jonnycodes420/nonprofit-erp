// server/core/ownDates.js · FIX-116. THE DATES AN ORGANIZATION KEEPS ON ITS
// PEOPLE ("Pledge visit"), READ IN ONE PLACE.
//
// The fields and the people are Core's, so the journey that starts from one asks
// here (PRODUCTS-1). The journeys' own rows are Programs', which hands its part
// over at boot (server/majorGifts/dateReminders.js, loaded by
// server/boot/signalReaders.js): journeys() below.
//
// A value is text and old files left words in them, so nothing here casts one.
"use strict";
const FIELD = "SELECT id, key, label, archived_at FROM custom_field_defs WHERE org_id=? AND entity='donor' AND type='date'";
const HERE = "deleted_at IS NULL AND erased_at IS NULL";

// The field a journey names, archived or not: { id, key, label, archived_at } or null.
// Only this organization's, only a person's, only a date.
const fieldOf = async (query, orgId, fieldId) => (fieldId ? (await query(`${FIELD} AND id=?`, [orgId, String(fieldId)]))[0] || null : null);
const allFields = (query, orgId) => query(`${FIELD} ORDER BY position, label`, [orgId]);
const liveFields = async (query, orgId) => (await allFields(query, orgId)).filter(f => !f.archived_at);

// Everybody with something in the field. `only`: some people. `where`: an audience, on the alias d.
const peopleWith = (query, orgId, key, { only = null, where = { sql: "", params: [] } } = {}) => query(
  `SELECT d.id, d.name, d.deceased, d.do_not_contact, d.do_not_solicit, d.custom_fields->>(?::text) AS value
     FROM donors d
    WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.is_sample IS NOT TRUE
      AND btrim(COALESCE(d.custom_fields->>(?::text), '')) <> ''${only ? " AND d.id = ANY(?::text[])" : ""}${where.sql}
    ORDER BY d.name, d.id`, [key, orgId, key, ...(only ? [only] : []), ...where.params]);
const countWith = async (query, orgId, key) => (await query(
  `SELECT COUNT(*)::int AS n FROM donors WHERE org_id=? AND ${HERE} AND btrim(COALESCE(custom_fields->>(?::text), '')) <> ''`, [orgId, key]))[0].n;
// donor id -> { name, custom_fields } for the people still here.
async function valuesOf(query, orgId, donorIds) {
  if (!donorIds.length) return new Map();
  return new Map((await query(`SELECT id, name, custom_fields FROM donors WHERE org_id=? AND id = ANY(?::text[]) AND ${HERE}`, [orgId, donorIds])).map(d => [d.id, d]));
}

// SQL: this person ($id, $org) is still here, and stays so until the statement's
// transaction ends. A start that read them a moment ago can't land on somebody
// moved to the trash since: it waits for that move, then writes nothing.
const STILL_HERE = `EXISTS (SELECT 1 FROM donors d WHERE d.id=?::text AND d.org_id=?::text AND d.deleted_at IS NULL AND d.erased_at IS NULL FOR SHARE)`;

let rows = null;
const wire = r => { rows = r; };
const journeys = () => { if (!rows) require("../boot/signalReaders"); return rows; };

module.exports = { allFields, countWith, fieldOf, journeys, liveFields, peopleWith, STILL_HERE, valuesOf, wire };
