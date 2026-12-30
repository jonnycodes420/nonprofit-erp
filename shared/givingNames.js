// shared/givingNames.js · FIX-111. THE COMPANIES PEOPLE NAME WHEN ASKED WHERE ELSE THEIR GIFTS COME IN, AND THE BEST WAY IN FOR EACH.
//
// Beside connectionsLive.js, which says what Steward connects to and how that is known. Three ways:
//   direct    Steward connects to it (a CONNECTIONS entry that is live and brings gifts in)
//   file      it gives a report to download, and Steward has a reader for that report (shared/importShape/systems/)
//   address   its own help pages say it sends each gift to an address you choose. `seen` is that page, read 2026-12-29.
//             Steward has not been run against it, and no screen says it has.
// A name that isn't here gets the sentence that starts with "If". Never add one as "address" without its `seen`.
import { isLive } from "./connectionsLive.js";
import { editDistance } from "./nearNames.js";

const file = (name, ...also) => ({ name, way: "file", also });
const direct = (key, name, ...also) => ({ name, way: "direct", key, also });
const address = (name, seen, ...also) => ({ name, way: "address", seen, also });
export const GIVING_NAMES = [
  direct("stripe", "Stripe"), direct("paypal", "PayPal"), direct("zeffy", "Zeffy"), direct("givebutter", "Givebutter"), direct("square", "Square"),
  file("Benevity"), file("Bloomerang"), file("Cash App"), file("Donorbox"), file("DonorPerfect"), file("eTapestry"), file("Kindful"), file("Little Green Light"),
  file("Neon CRM", "Neon", "NeonCRM"), file("Network for Good"), file("QuickBooks"), file("Raiser's Edge", "Raisers Edge", "Blackbaud"), file("Salesforce"), file("Venmo"),
  address("Every.org", "https://docs.every.org/docs/webhooks/nonprofit-webhook", "Every", "everyorg"),
  address("Fundraise Up", "https://fundraiseup.com/docs/webhooks/"),
  address("Raisely", "https://developers.raisely.com/docs/about-webhooks"),
  address("GoFundMe Pro", "https://prosupport.gofundme.com/hc/en-us/articles/41221411214619-Using-webhooks", "Classy"),
  address("Anedot", "https://help.anedot.com/knowledge/webhooks"),
  address("Funraise", "https://funraise.org/developers/webhooks"),
  address("Chuffed", "https://docs.chuffed.org/en/articles/13567169"),
  address("iDonate", "https://www.idonate.com/knowledge/webhook-payload-structures"),
];

const flat = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
// Two neighbouring letters swapped ("Pyapal") is one slip.
const swapped = (a, b) => a.length === b.length && [...a].some((c, i) => c !== b[i] && a.slice(0, i) + (a[i + 1] || "") + c + a.slice(i + 2) === b);
const READY = GIVING_NAMES.filter(n => n.way !== "direct" || isLive(n.key)).map(n => ({ ...n, flats: [n.name, ...n.also].map(flat) }));

// What she typed -> { name, way, key, exact }, or null for a company Steward doesn't know. A slip or two still finds it, and so
// does the start of a name. `exact` false is another word than she typed, and the screen lets her say it is another company.
export function findGivingName(typed) {
  const t = flat(typed);
  if (t.length < 2) return null;
  const say = (n, exact) => ({ name: n.name, way: n.way, key: n.key || null, exact });
  const whole = READY.find(n => n.flats.includes(t));
  if (whole) return say(whole, flat(whole.name) === t);
  if (t.length < 4) return null;
  const starts = READY.filter(n => n.flats.some(f => f.startsWith(t)));
  if (starts.length === 1) return say(starts[0], false);
  let best = null, tie = false;
  for (const n of READY) for (const f of n.flats) {
    const d = swapped(t, f) ? 1 : editDistance(t, f), most = f.length < 5 ? 0 : f.length < 8 ? 1 : 2;
    if (d > most) continue;
    if (!best || d < best.d) { best = { n, d }; tie = false; } else if (d === best.d && best.n !== n) tie = true;
  }
  return best && !tie ? say(best.n, false) : null;
}
