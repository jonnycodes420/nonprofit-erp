// shared/connectionCard.js · CONNECT-5 item 6. ONE CARD SHAPE: EVERY CONNECTION IS IN ONE OF THREE STATES.
//
// "Connected" answered whether a key was on file. The walk of 16 Dec found Xero "Connected" with nothing ever sent and
// 56 gifts waiting behind a choice nobody was told about. So a card, whatever it connects, says one of:
//
//   not_set_up   Not set up
//   set_up       Set up, nothing has moved yet     and the step that is missing
//                Set up, nothing moving now        the same, when something moved before: its last count and day stay
//   moving       Moving                            and what moved last, with how many and when
//
// The server's cards (server/connections/cardFacts.js) and the cards the Connections page draws itself (the mailbox,
// the BCC address, API keys, webhooks, Zapier) all go through shapeOf. Pure: no DB, no clock, no JSX.

export const STATE_WORDS = {
  not_set_up: { label: "Not set up", definition: "Nothing comes in or goes out through it yet." },
  set_up: { label: "Set up, nothing has moved yet", definition: "It is set up, and nothing has come through it yet. The step that is missing is beside it." },
  stopped: { label: "Set up, nothing moving now", definition: "Something came through it before, and nothing is coming through now. What to do about it is beside it." },
  sign_in: { label: "Needs signing in again", definition: "Steward was refused at the sign-in, so nothing can go through it until somebody signs in again." },   // FIX-93
  needs_you: { label: "Needs you", definition: "Steward reached it and couldn't read what it sent. The payments are beside it, and none of them is counted yet." },   // FIX-113
  moving: { label: "Moving", definition: "Something came through it, and nothing stops the next one. The last count and day are beside it." },
};

/**
 * @param f.connected  a person has set it up
 * @param f.last       { at, count, words } the last thing that really moved, or null
 * @param f.before     something came through it once, whether or not it is still on file (FIX-89 item 2): a gift removed
 *                     since, a payout, a charge. Then it never says "nothing has moved yet".
 * @param f.stopped    something stops it today
 * @param f.signIn     the provider refused the sign-in (FIX-93): it wins over "nothing has moved yet"
 * @param f.unreadable what it sends can't be read (FIX-113): the card says it needs somebody
 * @param f.step       { label } the one step that starts it, or null
 * @param f.sentence   the card's own sentence: what is missing, or how it is going
 */
export function shapeOf({ connected, last = null, before = false, stopped = false, step = null, signIn = false, unreadable = false, sentence = "", questions = 0, disconnect = null }) {
  const had = !!(last && last.at);
  const state = !connected ? "not_set_up" : had && !stopped ? "moving" : "set_up";
  const w = STATE_WORDS[state === "set_up" && unreadable ? "needs_you" : state === "set_up" && signIn ? "sign_in" : state === "set_up" && (had || before) ? "stopped" : state];
  return { state, label: w.label, definition: w.definition, sentence, step: state === "moving" ? null : step,
    last: connected && had ? last : null, questions: Number(questions) || 0, disconnect: connected ? disconnect : null };
}

export default { STATE_WORDS, shapeOf };
