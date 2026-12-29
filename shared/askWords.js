// shared/askWords.js · FIX-159. DO THESE WORDS NEED "ASK:" IN FRONT OF THEM?
// Not when they say it themselves ("Ask $20,000"), and never for a pledge being collected ("Collect $500: the pledge as
// promised."), which is owed and not asked for.
export const saysOwnStep = words => /^(Ask|Collect)\b/.test(String(words || "").trim());
