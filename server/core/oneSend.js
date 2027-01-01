// server/core/oneSend.js · FIX-308. WHAT A PERSON IS TOLD WHEN THE EMAIL THEY SENT IS ALREADY GOING, AND THE WAY IN FOR EVERY PRODUCT.
//
// The rule and its record are server/mail/oneSend.js, which hands its two doors here with provide().
"use strict";
let impl = null;
const provide = doors => { impl = doors; };
// recordPress({ orgId, to, what, by, about }) → the yes, or a SendOnce. letGo(yes) when the send is over, whatever happened.
const recordPress = ({ about, ...press }) => impl.recordPress({ about, ...press });
const letGo = yes => (yes ? impl.letGo(yes) : Promise.resolve());

// `sentence` is the whole answer to a press; `why` is the same beside a name in a list.
const SAYS = {
  being_sent: ["This is being sent right now, so nothing was sent twice.", "this is being sent right now"],
  just_sent: ["This just went, so nothing was sent twice. To send it again, wait a minute.", "this just went"],
  already_sent: ["This already went, so nothing was sent twice.", "this already went"],
  stopped: ["Steward stopped while this was going, so it may have gone. Ask them, or press Send again to send it anyway.", "Steward stopped while this was going, so it may have gone"],
  unconfirmed: ["The email service didn't confirm this, so it may have gone. Ask them, or press Send again to send it anyway.", "the email service didn't confirm it, so it may have gone"],
};
class SendOnce extends Error {
  constructor(code, last = null) {
    super(SAYS[code][0]);
    this.last = last;   // the yes that has it: who pressed, and when it went
    Object.assign(this, { status: 409, refusal: true, code, sentence: SAYS[code][0], why: SAYS[code][1], mayHaveGone: code === "stopped" || code === "unconfirmed" });
  }
}
const isOnce = e => e instanceof SendOnce;
const isCode = code => Object.prototype.hasOwnProperty.call(SAYS, String(code || ""));
const whyOf = code => SAYS[code][1];

const GIVEN_UP = { name: "send_given_up", message: "Another press took this over, so this one sent nothing." };

module.exports = { provide, recordPress, letGo, SendOnce, isOnce, isCode, whyOf, SAYS, GIVEN_UP };
