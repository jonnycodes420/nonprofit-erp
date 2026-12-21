// server/mail/staffType.js · TYPE-1. THE TYPEFACES OF STEWARD'S OWN EMAILS TO STAFF: Besley for a heading, Jost for the
// text, and behind them Georgia and Helvetica for the many mail apps that load no web font. A builder writes the
// stacks into its styles as they stand, 'Besley',Georgia,serif and 'Jost',Helvetica,Arial,sans-serif; withFaces adds the two files' @font-face rules to any email that names them, and the
// Resend client (server/boot/steps-1.js) calls it on every send, so no builder has to. Mail to a donor keeps the
// org's own type and names neither.
"use strict";
const { publicAppUrl } = require("../shared/publicUrl");

const NAMES = /'(?:Besley|Jost)'\s*,/;

// Hidden from Outlook on Windows: Word's engine reads an @font-face it can't load and draws Times instead of the next
// font in the stack. The files are the app's own cut (client/public/fonts/app-fonts.css), whose heaviest weight is 500,
// so an inline 700 draws as 500 in Jost and as a real bold in Helvetica.
function faces() {
  const at = f => `url('${publicAppUrl()}/fonts/${f}') format('woff2')`;
  return "<!--[if !mso]><!--><style data-staff-type>"
    + `@font-face{font-family:'Besley';font-style:normal;font-weight:400 1000;font-display:swap;src:${at("besley-app-latin.woff2")}}`
    + `@font-face{font-family:'Jost';font-style:normal;font-weight:300 1000;font-display:swap;src:${at("jost-app-latin.woff2")}}`
    + "</style><!--<![endif]-->";
}

function withFaces(html) {
  if (typeof html !== "string" || !NAMES.test(html) || html.includes("data-staff-type")) return html;
  return html.includes("</head>") ? html.replace("</head>", () => faces() + "</head>") : faces() + html;
}

module.exports = { withFaces };
