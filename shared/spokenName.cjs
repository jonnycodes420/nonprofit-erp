// shared/spokenName.cjs · FIX-212. WHAT A SERVER FILE CALLS SOMEBODY WHEN IT WRITES TO THEM.
// A record made from a file that had an email and no name is named by that email until somebody names it. An email address is
// nobody's name, so a letter, an email or a public page that reads one uses the words it has for somebody with no name.
// shared/greeting.js holds the same rule for everything that goes through it.
"use strict";
const nameIsAddress = name => /^\s*[^\s@]+@[^\s@]+\s*$/.test(String(name || ""));
const spokenFirst = name => (nameIsAddress(name) ? "" : String(name || "").trim().split(/\s+/)[0] || "");
module.exports = { nameIsAddress, spokenFirst };
