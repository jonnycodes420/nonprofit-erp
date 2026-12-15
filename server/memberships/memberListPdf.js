// server/memberships/memberListPdf.js · HONEST-11 item 1. MEMBERS AS A PDF, NOT window.print().
//
// The Members list's "Download PDF" is the same file shape as every report
// download (server/reports/reportPdf.js): the org's name, the day it was
// produced, every row the screen shows, and what each column means. The rows
// are listMembers' (./memberList.js), with the screen's filter and sort.
"use strict";
const { civilOf } = require("../../shared/numbers/orgTime");   // a stored day is read as its own day, never through a UTC Date

const { renderReportPdf, pdfFilename } = require("../reports/reportPdf");

const STATUS_WORD = { active: "Active", grace: "Grace", lapsed: "Lapsed", cancelled: "Canceled", renewed: "Renewed" };
const COLUMNS = [
  { key: "donor_name", label: "Member", type: "text", definition: "The person who holds the membership." },
  { key: "level_name", label: "Level", type: "text", definition: "The membership level they hold or held." },
  { key: "status", label: "Status", type: "text", definition: "Active and in-grace members hold a current membership; lapsed ones have passed their grace period; canceled ones were stopped." },
  { key: "joined_on", label: "Joined", type: "date", definition: "The day they first became a member." },
  { key: "ends", label: "Expires", type: "text", definition: "The last day of the current term. Lifetime memberships do not expire. A canceled one shows the day it was canceled." },
];

// `displayDate` is shared/displayDate.js's, so a day reads as it does on screen.
function cellFormatter(displayDate) {
  return (v, type) => {
    if (v == null || v === "") return "";
    if (type === "date") return displayDate(civilOf(v));
    return String(v);
  };
}

async function renderMemberListPdf({ rows, status, orgName, logo, today, displayDate }) {
  const title = status ? `Members · ${STATUS_WORD[status]}` : "Members";
  const { endWords } = await import("../../shared/membership.js");   // HONEST-13 item 2: the screen's own words
  const shaped = rows.map(r => ({ ...r, status: STATUS_WORD[r.status] || r.status,
    ends: endWords({ status: r.status, expiresOn: civilOf(r.expires_on), canceledOn: r.canceled_on }, displayDate) }));
  const pdf = await renderReportPdf({
    title, question: "Everyone on the Members list in Steward, in the order the screen shows them.",
    orgName, logo, producedOnLabel: displayDate(today), columns: COLUMNS, rows: shaped,
    totals: { count: shaped.length, sums: [] }, capped: shaped.length >= 1000,
    definitions: [{ label: "Who is listed", definition: "Each person counts once per membership. The list is the one on Memberships, with the same filter." }],
  }, cellFormatter(displayDate));
  return { pdf, filename: pdfFilename(title, today) };
}

module.exports = { renderMemberListPdf, COLUMNS };
