// server/shared/lazy.js · FIX-304. A FILE HELD BACK FROM THE TOP IS LOOKED UP ONCE.
//
// Some files load each other, so one of them asks for the other inside a function, when it is called. Node remembers the
// file, but not always the way this folder spells it, and then reads the disk for a package.json on every call: one open of
// a donor's page asked about 600 times. So it is still asked for when it is first needed, never at the top, and kept.
//
//   const giftPerson = lazy(() => require("../../shared/numbers/giftPerson"));
//   giftPerson().WITHOUT_ERASED(sql)
//
// Nothing is kept until the file has answered with something: one that failed is asked for again, and so is one asked for
// while it is still loading, whose empty start would otherwise be kept for good.
"use strict";

function lazy(load) {
  let kept = null;
  return () => {
    if (kept !== null) return kept;
    const file = load();
    if (typeof file === "function" || Object.keys(file).length) kept = file;
    return file;
  };
}

module.exports = { lazy };
