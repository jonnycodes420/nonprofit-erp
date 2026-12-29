// shared/numbers/sumOf.js · FIX-152. One column of a file's rows, in whole cents, added up. A row without one adds nothing.
"use strict";
const sumOf = (rows, key) => rows.reduce((n, r) => n + (r[key] || 0), 0);
module.exports = { sumOf };
