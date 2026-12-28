// client/src/components/settings/PhoneAlerts.jsx · FIX-119. SETTINGS > NOTIFICATIONS > ON YOUR PHONE.
//
// What rings this person's phone, which phones, and a test (server/core/phone/). Hers alone, in this organization. The phone
// asks for permission only when she presses Turn on; until then nothing is sent anywhere. Not drawn where Steward has no
// key pair to send with.
import { useEffect, useState } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { useLiveRead } from "../../lib/liveRead";
import { displayDateShort } from "../../../../shared/displayDate";
import { countLabel, plural } from "../../../../shared/countWords";
import { browserState, onPhone, turnOn } from "../../lib/phoneAlerts";
import { Figure } from "../Figure";

const card = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "24px 28px", marginBottom: 20 };
const line = { display: "flex", alignItems: "flex-start", gap: 12, padding: "11px 0", minHeight: 44, boxSizing: "border-box", borderTop: "1px solid " + T.bg2 };
const box = { width: 18, height: 18, margin: "1px 0 0", accentColor: T.greenMid, flexShrink: 0, cursor: "pointer" };
const strong = { fontSize: 14, fontWeight: 600, color: T.ink };
const soft = { fontSize: 12.5, color: T.ink3, marginTop: 2, lineHeight: 1.5 };
const plain = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, minHeight: 44, padding: "0 20px", color: T.ink, fontSize: 14, fontWeight: 600, fontFamily: "inherit", cursor: "pointer" };
const main = { ...plain, background: T.greenDk, border: "none", color: T.onFill };
const usd = c => "$" + (c / 100).toLocaleString("en-US");
const STEPS = ["Tap Share in Safari. On a newer iPhone it is behind the three dots.", "Choose Add to Home Screen, then Add.", "Open Steward from its new icon and come back to this page."];
const HEAR = "Hear about a big gift when it lands.";

// The sentence under the title: where alerts go now, and what this browser can do about it.
function intro(state, devices, phone) {
  const here = devices.find(d => d.here), it = phone ? "phone" : "computer";
  if (state === "home-screen") return `${HEAR} An iPhone needs Steward on its Home Screen first.`;
  if (state === "blocked") return `Alerts for Steward are blocked on this ${it}. Turn them on in the ${phone ? "phone" : "browser"}'s settings, then come back.`;
  if (here) return `Alerts are on for this ${it}.`;
  const n = k => devices.filter(d => d.kind === k).length;
  const to = [n("phone") && countLabel(n("phone"), "phone"), n("computer") && countLabel(n("computer"), "computer")].filter(Boolean).join(" and ");
  if (state === "cannot") return to ? `Alerts come to ${to}. This browser can't show them.` : "This browser can't show alerts. Open Steward on your phone.";
  if (to) return `Alerts come to ${to}. To add another, open Steward on it and come to this page. You can also get them on this ${it}.`;
  return `${HEAR} You choose what is worth an alert, and only you get yours.${phone ? "" : " For your phone, open Steward on it and come to this page."}`;
}

export function PhoneAlerts({ onNavigate, isReadOnly }) {
  const { data, error } = useLiveRead("settings.phone-alerts", ["org", "gift"], () => apiFetch("/me/phone-alerts"));
  const [mine, setMine] = useState(null);   // what she just changed, shown until the next read lands
  const [busy, setBusy] = useState("");
  const [said, setSaid] = useState("");
  const [state, setState] = useState(browserState);
  useEffect(() => { setMine(null); }, [data]);
  useEffect(() => {   // back from the phone's settings, where she may have changed it
    const again = () => setState(browserState());
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => { window.removeEventListener("focus", again); document.removeEventListener("visibilitychange", again); };
  }, []);
  const s = mine || data;
  if (!s) return error ? <div style={card} data-testid="phone-alerts"><div role="alert" style={{ fontSize: 13, color: T.ink }}>{errorMessage(error, "Your phone alerts could not be read.")}</div></div> : null;
  if (!s.available) return null;

  const run = async (what, work, fallback) => {
    setBusy(what); setSaid("");
    try { await work(); } catch (e) { setMine(s); setSaid(errorMessage(e, fallback)); }
    setBusy("");
  };
  const save = (key, value) => run(key, async () => {
    setMine({ ...s, on: { ...s.on, [key]: value } });
    setMine(await apiFetch("/me/phone-alerts", { method: "PUT", body: JSON.stringify({ [key]: value }) }));
  }, "That did not save. Try again.");
  const start = () => run("start", async () => {
    const next = await turnOn(s.publicKey);
    setState(browserState());
    if (next) setMine(next); else setSaid("Alerts are still off, because this browser wasn't given permission.");
  }, "Alerts could not be turned on. Try again.");
  const test = () => run("test", async () => setSaid((await apiFetch("/me/phone-alerts/test", { method: "POST", body: "{}" })).sentence), "The test alert could not be sent. Try again.");
  const remove = d => run(d.id, async () => setMine(await apiFetch(`/me/phone-alerts/devices/${encodeURIComponent(d.id)}`, { method: "DELETE" })), "That did not work. Try again.");

  const working = busy !== "", phone = onPhone(), { on, last30, devices } = s, here = devices.some(d => d.here);
  const steps = state === "home-screen", choices = !steps && (devices.length > 0 || state === "ready");
  const tick = key => <input id={"phone-" + key} type="checkbox" data-testid={"phone-" + key} checked={!!on[key]} disabled={busy === key} onChange={() => save(key, !on[key])} style={box} />;
  const row = (key, label, help) => (
    <label key={key} htmlFor={"phone-" + key} style={{ ...line, cursor: "pointer" }}>
      {tick(key)}<div><div style={strong}>{label}</div>{help && <div style={soft}>{help}</div>}</div>
    </label>);
  const alerts = countLabel(last30.count, "alert");
  return (
    <div style={phone ? { ...card, padding: "22px 20px" } : card} data-testid="phone-alerts" data-state={here && state === "ready" ? "on" : state}>
      <style>{".phone-count .figure-inline{text-decoration:underline;text-underline-offset:2px}"}</style>
      <div style={{ fontFamily: "var(--font-serif)", fontSize: 20, color: T.ink }}>On your phone</div>
      <div style={{ fontSize: 13.5, color: T.ink3, marginTop: 4, marginBottom: 14, lineHeight: 1.55 }}>{intro(state, devices, phone)}</div>
      {steps && <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>{STEPS.map((words, i) => (
        <li key={words} style={{ display: "flex", gap: 12, alignItems: "flex-start", marginBottom: 14, fontSize: 14, lineHeight: 1.45, color: T.ink }}>
          <span aria-hidden="true" style={{ width: 24, height: 24, borderRadius: 99, background: T.bg2, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0, fontSize: 13, fontWeight: 600 }}>{i + 1}</span>{words}
        </li>))}</ol>}
      {choices && <>
        <div style={line}>
          {tick("gift")}
          <div>
            <div style={{ ...strong, display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, marginTop: phone ? -12 : -6 }}>
              <label htmlFor="phone-gift" style={{ cursor: "pointer" }}>A gift of</label>
              <select aria-label="The smallest gift that brings an alert" data-testid="phone-size" value={on.giftCents} disabled={busy === "giftCents"} onChange={e => save("giftCents", Number(e.target.value))}
                style={{ font: "inherit", color: T.ink, background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, minHeight: phone ? 44 : 32, padding: "0 8px", cursor: "pointer" }}>
                {s.sizes.map(c => <option key={c} value={c}>{usd(c)}</option>)}
              </select>
              <label htmlFor="phone-gift" style={{ cursor: "pointer" }}>or more</label>
            </div>
            <div style={{ ...soft, marginTop: 4 }} data-testid="phone-last30">
              At this size you would have had {!last30.count ? "no alerts" : !last30.source ? alerts
                : <span className="phone-count"><Figure variant="inline" why={false} figureKey="phone-alerts" value={last30.count} suffix={" " + plural(last30.count, "alert")} label={`Gifts of ${usd(on.giftCents)} or more`} source={last30.source} /></span>} in the last {last30.days} days.
            </div>
          </div>
        </div>
        {s.imports && row("assigned", "Only gifts from people assigned to me")}
        {row("card_failed", "A monthly gift’s card is declined")}
        {s.calendar ? row("meeting", "A meeting in an hour", "From the calendar you connected.")
          : <div style={line}><input type="checkbox" checked={false} disabled readOnly aria-label="A meeting in an hour" style={{ ...box, cursor: "default" }} />
              <div><div style={strong}>A meeting in an hour</div>
                {isReadOnly ? <div style={soft}>This needs a connected calendar.</div>
                  : <button type="button" data-testid="phone-calendar" onClick={() => onNavigate && onNavigate("settings", { section: "connections" })} style={{ ...plain, marginTop: 8 }}>Connect a calendar</button>}</div></div>}
        {row("refund", "A refund")}
        {s.imports && row("import", "An import finished", "Only a large one that runs while you do something else.")}
        {row("names", "Show donors’ names on the lock screen", "While this is off, an alert says “A $1,500 gift came in.” Anyone who can see your phone can read an alert.")}
        <div style={{ borderTop: "1px solid " + T.bg2, paddingTop: 12, fontSize: 12.5, color: T.ink3, lineHeight: 1.5 }}>
          Nothing comes between 9 PM and 7 AM except a meeting. What came in overnight is one alert at 7. Donors never get these.
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
          {devices.length > 0 && <button type="button" data-testid="phone-test" disabled={working} onClick={test} style={{ ...plain, flex: phone ? "1 1 100%" : "none" }}>Send me a test alert</button>}
          {!here && state === "ready" && <button type="button" data-testid="phone-on" disabled={working} onClick={start} style={{ ...(devices.length ? plain : main), flex: phone ? "1 1 100%" : "none" }}>
            {devices.length || !phone ? `Turn on for this ${phone ? "phone" : "computer"}` : "Turn on alerts"}</button>}
        </div>
      </>}
      {said && <div role="status" data-testid="phone-said" style={{ fontSize: 13, color: T.ink, marginTop: 10 }}>{said}</div>}
      {choices && devices.length > 0 && <div style={{ borderTop: "1px solid " + T.bg2, marginTop: 16, paddingTop: 14 }} data-testid="phone-devices">
        <div style={strong}>Where alerts go</div>
        {devices.map(d => <div key={d.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 8, fontSize: 14, color: T.ink }}>
          <span>{d.here ? "This " : ""}{d.name}, since {displayDateShort(d.since, new Date())}</span>
          <button type="button" aria-label={`Remove ${d.name}`} disabled={working} onClick={() => remove(d)} style={{ ...plain, minHeight: phone ? 44 : 36, padding: "0 14px" }}>Remove</button>
        </div>)}
      </div>}
    </div>
  );
}
