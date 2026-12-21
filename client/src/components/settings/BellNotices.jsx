// client/src/components/settings/BellNotices.jsx · FIX-77 item 4. SETTINGS > NOTIFICATIONS.
//
// Which money events ring this person's bell (server/core/bell.js). Each switch is hers alone; nothing here sends an
// email (her emails are under Your email).
import { useEffect, useState } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { useLiveRead } from "../../lib/liveRead";

const card = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "24px 28px", marginBottom: 20 };
const rowStyle = { display: "flex", alignItems: "flex-start", gap: 12, padding: "10px 0", borderTop: "1px solid " + T.bg2, cursor: "pointer" };
const box = { width: 16, height: 16, marginTop: 2, accentColor: T.greenMid, flexShrink: 0 };
const usd = c => "$" + (Number(c || 0) / 100).toLocaleString("en-US", { maximumFractionDigits: Number(c) % 100 ? 2 : 0, minimumFractionDigits: Number(c) % 100 ? 2 : 0 });
const ROWS = [
  { key: "gift", label: f => `A gift of ${usd(f)} or more`, help: "Entered by someone on the team or taken online. The size is the one Home's Calls to make uses; an admin changes it there." },
  { key: "refund", label: () => "A refund", help: "Any size. It opens the gift it refunds." },
  { key: "card_failed", label: () => "A monthly gift's card is declined", help: "It opens the plan on the person's page." },
  { key: "import", label: () => "An import finished", help: "Who brought it in, and how many people and gifts it added. It opens the import." },
  { key: "import_undone", label: () => "An import was undone", help: "It opens the import." },
];

export function BellNotices() {
  // Read live: the big-gift size is an org setting, so a change to it (or to her switches from another tab) re-reads.
  const { data, error } = useLiveRead("settings.bell-prefs", ["org"], () => apiFetch("/me/bell-prefs"));
  const [mine, setMine] = useState(null);   // what she just switched, shown until the next read lands
  const [saving, setSaving] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { setMine(null); }, [data]);
  const s = mine || data || null;
  useEffect(() => { if (error) setErr(errorMessage(error, "Your notifications could not be read.")); }, [error]);
  const flip = async key => {
    const was = s;
    setSaving(key); setErr("");
    setMine({ ...s, kinds: { ...s.kinds, [key]: !s.kinds[key] } });
    try { setMine(await apiFetch("/me/bell-prefs", { method: "PUT", body: JSON.stringify({ [key]: !was.kinds[key] }) })); }
    catch (e) { setMine(was); setErr(errorMessage(e, "That did not save. Try again.")); }
    setSaving(null);
  };
  return (
    <div style={card} data-testid="bell-notices">
      <div style={{ fontFamily: "'DM Serif Display',Georgia,serif", fontSize: 20, color: T.ink }}>In the bell</div>
      <div style={{ fontSize: 13, color: T.ink3, marginTop: 4, marginBottom: 14, lineHeight: 1.55, maxWidth: 620 }}>
        What shows in the bell at the top of every page, for you alone. Each notice stays {s ? s.days : 14} days and opens its record. Nothing here sends an email.
      </div>
      {!s && !err && <div style={{ fontSize: 13.5, color: T.ink3 }}>Reading your notifications…</div>}
      {s && ROWS.map(r => (
        <label key={r.key} style={rowStyle}>
          <input type="checkbox" data-testid={"bell-" + r.key} checked={!!s.kinds[r.key]} disabled={saving === r.key} onChange={() => flip(r.key)} style={box} />
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: T.ink }}>{r.label(s.giftFloorCents)}</div>
            <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 2, lineHeight: 1.5 }}>{r.help}</div>
          </div>
        </label>
      ))}
      {err && <div role="alert" style={{ fontSize: 13, color: T.ink, marginTop: 10 }}>{err}</div>}
    </div>
  );
}
