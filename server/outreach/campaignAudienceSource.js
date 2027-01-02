// server/outreach/campaignAudienceSource.js · DONOR-3 item 2. "WHO IT GOES TO" OPENS ITS PEOPLE.
// Registered in server/reports/sourceModules.js:
//   campaign-waiting   the people an email that stopped partway hasn't reached (FIX-201, campaignSend.js waiting()).
//   campaign-audience  the people a campaign email goes to (part=reach), or the people it
//                      can't reach (part=cannot), from campaignAudience: the same decision
//                      the send makes for each person (FIX-26), so the count on the editor's
//                      right panel and the list it opens are one computation.
// Params: part, and either campaign (a saved one: its own segment and words, read here) or the editor's
// live segment (as JSON) with donorOnlyCopy and asksForGift, what its unsaved words say (FIX-125). ifOn: as it is once Campaign emails are on (FIX-322).
"use strict";
const S = () => require("../boot/share").ctx;
const PARTS = ["reach", "cannot"];

module.exports = function campaignAudienceSource({ FigureParamError }) {
  return {
    "campaign-waiting": {
      label: "Who hasn't had it",
      measure: () => "count",
      params: { campaign: "id:required" },
      sentence: () => "The people on this email's list who haven't had it: one person for each address, as the email goes once to an address.",
      js: async (orgId, p) => {
        const SEND = require("./campaignSend"), s = await SEND.openSend(p.campaign);
        if (!s || s.org_id !== orgId || s.state !== "stopped") return [];
        return (await SEND.waiting(s)).map(({ people: [d] }) => ({ id: d.id, type: "donor", donor_id: d.id, name: d.name, date: d.last_gift_date || null, amount: null, detail: d.deleted_at ? "in the Trash" : d.email || "no email address" }))
          .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")) || String(a.id).localeCompare(String(b.id)));
      },
    },
    "campaign-audience": {
      label: "Who it goes to",
      measure: () => "count",
      params: { segment: "segment", campaign: "id", part: "word:required", donorOnlyCopy: "bool", asksForGift: "bool", ifOn: "bool" },
      sentence: p => (p.part === "cannot"
        ? "The people this email is for who can't receive it, each with the reason: no email address, or they asked not to be emailed, or they are marked do not ask for money and it asks, or another rule of Donor mail."
        : "The people this email goes to when it is sent: everyone its audience holds who can receive it, each decided the way the send decides."),
      js: async (orgId, p) => {
        if (!PARTS.includes(p.part)) throw new FigureParamError("part is reach or cannot.");
        const seg = p.segment && typeof p.segment === "object" ? p.segment : {};
        const [saved] = p.campaign ? await S().query("SELECT * FROM campaigns WHERE id = ? AND org_id = ?", [p.campaign, orgId]) : [];
        if (p.campaign && !saved) throw new FigureParamError("That campaign isn't here any more.");
        const aud = await S().campaignAudience(saved || { segment: JSON.stringify(seg) }, orgId, { donorOnlyCopy: p.donorOnlyCopy === true, asksForGift: p.asksForGift === true, asIfOn: p.ifOn === true });
        const off = !(aud.orgGate && aud.orgGate.send);
        const row = (d, detail) => ({ id: d.id, type: "donor", donor_id: d.id, name: d.name, date: d.last_gift_date || null, amount: null, detail });
        if (p.part === "reach") return off ? [] : aud.recipients.map(d => row(d, d.email || "")).sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")) || String(a.id).localeCompare(String(b.id)));
        const out = [];
        if (off) for (const d of aud.recipients) out.push(row(d, "Donor mail is off"));
        for (const g of aud.leftOut) for (const d of g.people) out.push(row(d, g.reason === "do_not_ask" ? "marked do not ask for money" : String(g.reason || "").replace(/_/g, " ")));
        return out.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")) || String(a.id).localeCompare(String(b.id)));
      },
    },
  };
};
