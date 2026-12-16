// sources/people.js · CONNECT-5 item 1. A PAYMENT THAT NAMES ONLY A CUSTOMER STILL HAS A PERSON.
//
// SQUARE-1 found it in Square: a payment with a customer id and no name or email was dropped as "names nobody", when
// the provider's own customer record has both. Stripe, Givebutter and Zeffy can do the same. This is that read, once:
// only for a payment that is missing a name or an email, once per customer per run, five at a time, GETs only.
// A provider that refuses (401, 403) or no longer has the person (404) leaves the payment as it was; anything else
// (a blip) stops the read, so the next check tries again rather than losing the payment.
"use strict";

const KNOWN = new WeakMap();   // http handle -> Map("<kind>:<id>" -> person | null)

// list: raw payments. idOf(p): the person's id, or null when the payment already says who. read(id): the person.
// attach(p, person): the payment with the person on it.
async function attachPeople(list, { http, kind = "person", idOf, read, attach }) {
  if (!KNOWN.has(http)) KNOWN.set(http, new Map());
  const known = KNOWN.get(http), k = id => `${kind}:${id}`;
  const ids = [...new Set(list.map(idOf).filter(Boolean).map(String))].filter(id => !known.has(k(id)));
  for (let i = 0; i < ids.length; i += 5) {
    await Promise.all(ids.slice(i, i + 5).map(async id => {
      try { known.set(k(id), (await read(id)) || null); }
      catch (e) { if (![401, 403, 404].includes(e.status)) throw e; known.set(k(id), null); }
    }));
  }
  return list.map(p => { const id = idOf(p), who = id ? known.get(k(String(id))) : null; return who ? attach(p, who) : p; });
}

module.exports = { attachPeople };
