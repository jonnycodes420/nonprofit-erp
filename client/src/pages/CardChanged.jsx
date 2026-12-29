// FIX-235: back from Stripe after changing a card. The page asks Steward once how the gift stands, and says only that
// (server/give/cardChange.js, shared/cardChangeWords.js). Without an answer it says the one thing that is always true.
import { Fragment, useEffect, useState } from "react";
import { cardChangeWords } from "../../../shared/cardChangeWords.js";

const QUIET_MS = 2500;   // the answer is usually here by then, so the words don't change under the donor's eyes

export default function CardChanged({ api, orgSlug, orgName, visit, headingStyle, wordsStyle }) {
  const [answer, setAnswer] = useState(visit ? null : { is: "saving" });
  useEffect(() => {
    if (!visit) return undefined;
    let live = true;
    const quiet = setTimeout(() => setAnswer(a => a || { is: "saving" }), QUIET_MS);
    fetch(`${api}/give/${encodeURIComponent(orgSlug)}/card-change?s=${encodeURIComponent(visit)}`, { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(a => { if (live) setAnswer(a || { is: "saving" }); });
    return () => { live = false; clearTimeout(quiet); };
  }, [api, orgSlug, visit]);
  const { heading, words } = cardChangeWords(answer);
  return (
    <div role="status" data-testid="card-changed" data-is={answer ? answer.is : ""} style={{ visibility: answer ? "visible" : "hidden" }}>
      <div style={headingStyle}>{heading}</div>
      <div style={wordsStyle}>{words.split("{org}").map((part, i) => <Fragment key={i}>{i > 0 && <strong>{orgName}</strong>}{part}</Fragment>)}</div>
    </div>
  );
}
