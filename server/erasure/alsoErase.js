// server/erasure/alsoErase.js · MIGRATE-1. A NAME ANOTHER PRODUCT KEEPS, TAKEN OUT BY THE SAME ERASURE.
// erasePerson (server/donors/personData.js) runs each of these inside its own transaction. A product that keeps a
// person's name in a table of its own registers here, so the erasure never reaches into that product (PRODUCTS-1).
"use strict";
const steps = new Map();
// fn({ step, orgId, donorId, name, emails }), the addresses in small letters; name is null when it could be anybody's (one word, from a merged record); registered where the product's module loads, once per name.
const on = (key, fn) => { steps.set(key, fn); };
const run = async about => { for (const fn of steps.values()) await fn(about); };
// FIX-241: once for everybody the erasure is about, where a row may name several of them. fn({ step, orgId, about, whole }): `about` is
// server/erasure/family.js take()'s answer; `whole` is false when it runs again for somebody erased before, whose name nobody knows now.
// What it returns may hold `names`, more words to take out of other rows, and `files`, stored files that go.
const families = new Map();
const onFamily = (key, fn) => { families.set(key, fn); };
const family = async arg => {
  const out = { names: [], files: [] };
  for (const fn of families.values()) { const r = (await fn(arg)) || {}; out.names.push(...(r.names || [])); out.files.push(...(r.files || [])); }
  return out;
};
// FIX-111: the same for a person's own export. fn({ rows, orgId, donorId, ids, name, emails, alone }) answers what that product holds
// about them, under its own key; `rows(sql with $1.., args)` reads.
const copies = new Map();
const onExport = (key, fn) => { copies.set(key, fn); };
const gather = async about => { const out = {}; for (const [key, fn] of copies) out[key] = await fn(about); return out; };
module.exports = { on, run, onFamily, family, onExport, gather };
