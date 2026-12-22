import { useNavigate } from "react-router-dom";
import { T, Modal } from "./shared";
import { tabHref } from "../lib/appUrls";
import { planDisplayName } from "../lib/planNames";


export default function UpgradeModal({ open, onClose, reason, current, limit, plan }) {
  const navigate = useNavigate();

  if (!open) return null;

  const isSeat = reason === "seat_limit";
  const planName = planDisplayName(plan) || ""   /* HONEST-16: Billing's own name for it, never a second list */;

  return (
    <Modal onClose={onClose} width={440} zIndex={900} backdrop="rgba(var(--t-shade,15,26,18),0.72)" blur={false}
      padding="36px 32px" dialogStyle={{ background:T.bg,borderRadius:20,border:"1px solid "+T.bg3 }}
      ariaLabel="Upgrade your plan">
      <div>
        <div style={{ fontSize:26,fontWeight:400,color:T.ink,fontFamily:"var(--font-serif)",letterSpacing:"-0.02em",marginBottom:12,lineHeight:1.2 }}>
          {isSeat ? "Your team is growing." : "You're building real momentum."}
        </div>
        <div style={{ fontSize:14,color:T.ink3,lineHeight:1.65,marginBottom:8 }}>
          {isSeat
            ? <>You're using all <strong>{limit}</strong> seats on your plan{planName ? ` (${planName})` : ""}. Upgrade to add your whole team and keep growing.</>
            : <>You've reached <strong>{limit}</strong> donor records on your current plan. Upgrade to keep adding contacts and growing your database.</>}
        </div>
        <div style={{ fontSize:12,color:T.ink3,marginBottom:28 }}>
          {current} of {limit} {isSeat ? "seats" : "records"} used
          {planName && plan !== "trial" && <> · {planName} plan</>}
        </div>
        <div style={{ display:"flex",gap:10,flexWrap:"wrap" }}>
          <button
            onClick={() => { onClose(); navigate(tabHref("settings", { section: "billing" })); }}   /* HONEST-2 item 3: Settings → Billing, never the public pricing page */
            data-testid="upgrade-to-billing"
            style={{ flex:1,background:T.greenDk,border:"none",borderRadius:10,padding:"11px 16px",color:T.onFill,fontSize:13,fontWeight:700,cursor:"pointer" }}
          >
            See your plan →
          </button>
          <button
            onClick={onClose}
            style={{ flex:1,background:"transparent",border:"1px solid "+T.bg3,borderRadius:10,padding:"11px 16px",color:T.ink2,fontSize:13,fontWeight:600,cursor:"pointer" }}
          >
            Maybe later
          </button>
        </div>
      </div>
    </Modal>
  );
}
