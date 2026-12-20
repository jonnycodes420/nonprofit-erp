// communications/SentForYou.jsx · COMMS-4 item 4. SENT FOR YOU, EVERY TIME.
//
// The thank-yous and receipts Steward sends on its own, one card each: the email's picture, what sets it
// off, how many went this month (a figure: each one sent) and its switch. The switch is MailTypes.jsx's
// own, so turning one on asks the same question and passes the same two gates (hers here, Steward's for
// the organization) as Settings does. This file sends nothing and decides nothing.
import { useState } from "react";
import { T } from "../shared";
import { Figure } from "../Figure";
import { MailTypeSwitch } from "../MailTypes";
import { useMailTypes } from "../../lib/mailTypes";
import { MORE_PANELS } from "../../lib/commsTabs";
import { EmailPicture } from "../publicPages/PagePicture";
import { h2, softCard, textBtn } from "../publicPages/ppParts";
import { EmailPreview } from "./Everything";

// What sets each one off, in a few words. One with none here says its own sentence.
const WHEN = { gift_receipt: "After each gift", year_end: "Every January", recovered_thankyou: "When a failed card goes through", event_ticket: "When someone gets a ticket", journey_steps: "When a journey step comes due" };

export function SentForYou({ auto, onNavigate }) {
  const { page, types } = useMailTypes();
  const [preview, setPreview] = useState(null);
  if (!auto || !auto.length || !page) return null;
  const rows = auto.map(a => ({ ...a, t: types.find(t => t.key === a.key) })).filter(a => a.t);
  return (
    <section data-testid="sent-for-you" style={{ marginTop: 30 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "6px 14px", flexWrap: "wrap", marginBottom: 12 }}>
        <h2 style={h2}>Sent for you, every time</h2>
        <span style={{ fontSize: 13, color: T.ink3 }}>Thank-yous and receipts you turned on. Each one is yours.{page.mailOn ? "" : " Email is off for your organization, so none goes yet."}</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(262px, 100%), 1fr))", gap: 12 }}>
        {rows.map(({ key, t, count }) => {
          const live = t.on && page.mailOn;
          return (
            <div key={key} data-testid="auto-card" data-auto={key} data-state={live ? "live" : t.on ? "waiting" : "off"} style={{ ...softCard, padding: 12, display: "flex", gap: 12, alignItems: "center", minWidth: 0 }}>
              <button type="button" aria-label={`Preview ${t.name}`} onClick={() => setPreview({ source: "auto", typeKey: key, title: t.name })} style={{ width: 72, flexShrink: 0, background: "none", border: "none", padding: 0, cursor: "pointer" }}>
                <EmailPicture path={`/mail-types/${encodeURIComponent(key)}/preview`} ratio="5 / 4" label={`${t.name}, as it arrives`} /></button>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, lineHeight: 1.35 }}>{t.name}</div>
                <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.45, marginTop: 2 }}>{WHEN[key] || t.sentence}
                  {live && count ? <> &middot; <Figure variant="inline" whole value={count.value} label={`${t.name}, this month`} source={count.source} figureKey="auto.month" why={false} /> this month</> : t.on ? " \u00b7 starts when email is on" : " \u00b7 off"}</div>
              </div>
              <MailTypeSwitch typeKey={key} from="communications" bare />
            </div>
          );
        })}
      </div>
      <button type="button" onClick={() => onNavigate("settings", { section: "automatic" })} style={{ ...textBtn, marginTop: 10 }}>Everything Steward sends automatically &rarr;</button>
      {preview && <EmailPreview it={preview} onClose={() => setPreview(null)} />}
    </section>
  );
}

// The parts of the old Communications with no place of their own on the four tabs: kept whole, one press away.
export function MoreOfSending({ onNavigate }) {
  return (
    <section data-testid="sending-more" style={{ marginTop: 30 }}>
      <h2 style={{ ...h2, fontSize: 19 }}>More of what you send</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(210px, 100%), 1fr))", gap: 12, marginTop: 10 }}>
        {MORE_PANELS.map(p => (
          <button key={p.subtab} type="button" data-more={p.subtab} onClick={() => onNavigate("communications", { subtab: p.subtab })} style={{ ...softCard, padding: "12px 14px", textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}>
            <span style={{ display: "block", fontSize: 13.5, fontWeight: 700, color: T.ink }}>{p.label}</span>
            <span style={{ display: "block", fontSize: 12.5, color: T.ink3, marginTop: 3, lineHeight: 1.45 }}>{p.line}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
