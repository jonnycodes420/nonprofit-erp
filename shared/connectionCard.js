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
  stopped: { label: "Set up, nothing moving now", definition: "Something came through it before, and something stops it now. The step that starts it again is beside it." },
  moving: { label: "Moving", definition: "Something came through it, and nothing stops the next one. The last count and day are beside it." },
};

/**
 * @param f.connected  a person has set it up
 * @param f.last       { at, count, words } the last thing that really moved, or null
 * @param f.stopped    something stops it today
 * @param f.step       { label } the one step that starts it, or null
 * @param f.sentence   the card's own sentence: what is missing, or how it is going
 */
export function shapeOf({ connected, last = null, stopped = false, step = null, sentence = "", questions = 0, disconnect = null }) {
  const had = !!(last && last.at);
  const state = !connected ? "not_set_up" : had && !stopped ? "moving" : "set_up";
  const w = STATE_WORDS[state === "set_up" && had ? "stopped" : state];
  return { state, label: w.label, definition: w.definition, sentence, step: state === "moving" ? null : step,
    last: connected && had ? last : null, questions: Number(questions) || 0, disconnect: connected ? disconnect : null };
}

export default { STATE_WORDS, shapeOf };
