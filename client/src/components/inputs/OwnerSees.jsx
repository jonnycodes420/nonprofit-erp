// client/src/components/inputs/OwnerSees.jsx · FIX-253. THE LINE UNDER A TASK'S OWNER.
//
// When the person a task is given to sees only their own people and this task isn't about one of them, the server says so
// in one sentence (server/auth/ownerSees.js) and this shows it. Nothing is worked out here, and Save is never stopped.
// about: { taskIds } for saved tasks, or { donorId, householdId } for one not saved yet.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { isPortfolioUser } from "../../lib/portfolioRoutes.js";

export function useOwnerSees(ownerId, about, off = false) {
  const ask = ownerId && !off && !isPortfolioUser() ? JSON.stringify({ ownerId, ...about }) : "";
  const [got, setGot] = useState({ ask: "", sentence: "" });
  useEffect(() => {
    if (!ask) return undefined;
    let live = true;
    apiFetch("/tasks/owner-sees", { method: "POST", body: ask })
      .then(r => { if (live) setGot({ ask, sentence: (r && r.sentence) || "" }); })
      .catch(() => {});   // a warning that couldn't be read never stands in the way of the task
    return () => { live = false; };
  }, [ask]);
  return ask && got.ask === ask ? got.sentence : "";   // never the last owner's line under this one
}

export function OwnerSees({ ownerId, about, off = false, style = null }) {
  const sentence = useOwnerSees(ownerId, about, off);
  return <div role="status" data-testid="owner-sees" style={sentence ? { borderLeft: `3px solid ${T.gold}`, padding: "2px 0 2px 12px", fontSize: 13, lineHeight: 1.5, color: T.ink, ...style } : { display: "none" }}>{sentence}</div>;
}
