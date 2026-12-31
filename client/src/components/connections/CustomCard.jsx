// connections/CustomCard.jsx · FIX-111 item 5. THE OPENED CARD OF A COMPANY PEOPLE CONNECTED, AND THE STEPS ON A CLOSED ONE.
//
// Opened: what waits for her, one line for each problem and its answers; then "Same gift?"; then what she can do with the
// connection. One answer settles every message with the same problem, and nothing listed here is counted anywhere until it is.
import { useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { Figure } from "../Figure";
import { askConfirm } from "../ConfirmDialog";
import { errorMessage } from "../../lib/domainError";
import { disconnect } from "../../lib/disconnect";
import { useLiveRead } from "../../lib/liveRead";
import { SameGiftList } from "../settings/SourceFirstRead";
import { solid, quiet, words, field, SERIF, many, customPath, post, rememberAddress, madeAddress, cameWords, CopyAddress, PasteSample, SeeMessage, SigningSecret } from "./customParts";

const grey = { fontSize: 14, color: T.ink3, lineHeight: 1.55 };
const WAIT = "Your last press is still being saved.";
const small = b => ({ ...b, fontSize: 13.5, minHeight: 36, padding: "7px 14px" });

function Waiting({ w, funds, busy, can, onAnswer, onSee, onFields }) {
  return (
    <div data-testid="custom-waiting-row" data-reason={w.reason} data-messages={w.messages} style={{ display: "flex", gap: "10px 18px", alignItems: "center", flexWrap: "wrap", borderTop: "1px solid " + T.hair, padding: "14px 0" }}>
      <div style={{ flex: "1 1 300px", minWidth: 0 }}>
        <div style={{ fontSize: 14.5, fontWeight: 700, color: T.ink }}>{w.title}</div>
        <div style={{ ...grey, overflowWrap: "anywhere" }}>{w.sentence}</div>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {can && w.options.map((o, i) => o.do === "fund"
          ? <select key="fund" aria-label="Choose the fund" data-testid="custom-answer-fund" disabled={busy} value="" onChange={e => e.target.value && onAnswer(w, { do: "fund", value: e.target.value })} style={{ ...field, width: "auto", minHeight: 36, fontSize: 13.5, fontWeight: 700 }}>
            <option value="">{o.label}</option>{funds.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}<option value="none">No fund</option></select>
          : <button key={o.do + (o.value || "")} type="button" data-testid="custom-answer" data-do={o.do} data-value={o.value || undefined} disabled={busy} title={busy ? WAIT : undefined} onClick={() => (o.do === "fields" ? onFields() : onAnswer(w, o))} style={small(o.do === "use_field" && i === 0 ? solid : quiet)}>{o.label}</button>)}
        <button type="button" data-testid="custom-see" onClick={() => onSee(w.messageId)} style={small(quiet)}>See the message</button>
      </div>
    </div>);
}

// Pause, Resume, a new address and Start again: `act` says what happened, on the card and on the closed card alike.
function useActs(card, onChanged) {
  const [busy, setBusy] = useState(""), [said, setSaid] = useState(""), [error, setError] = useState("");
  const act = async (what, fn, words2) => { setBusy(what); setError(""); setSaid(""); try { const r = await fn(); setSaid(words2(r) || ""); onChanged(); return r; } catch (e) { setError(errorMessage(e, "That did not change.")); return null; } finally { setBusy(""); } };
  const newAddress = async () => {
    if (!(await askConfirm({ title: "Make a new address?", body: `The address ${card.name} has now stops at once. Paste the new one there, or its gifts won't reach Steward.`, yes: "Make a new address", no: "Keep this one" }))) return null;
    return act("address", async () => { const r = await post(card.id, "/address"); rememberAddress(card.id, r.address); return r; }, () => `This is the new address. Paste it in ${card.name}.`);
  };
  return { busy, said, setSaid, error, act, newAddress,
    resume: () => act("resume", () => post(card.id, "/resume"), r => `It is on again. ${cameWords(r.came)}`.trim()),
    pause: () => act("pause", () => post(card.id, "/pause"), () => "Paused. Messages are kept, and come in when you turn it back on."),
    startAgain: () => act("start", () => post(card.id, "/start-again"), () => "It takes messages again.") };
}
const Said = ({ a }) => <div role="status">{a.error ? <div data-testid="custom-act-error" style={{ fontSize: 14, color: T.terraText, marginTop: 8 }}>{a.error}</div> : a.said ? <div data-testid="custom-act-said" style={{ fontSize: 14, color: T.ink, marginTop: 8 }}>{a.said}</div> : null}</div>;

// The closed card's own step: paused, stopped, or nothing has arrived yet.
export function CustomStep({ card, onChanged, onNew }) {
  const f = card.custom, a = useActs(card, onChanged), [paste, setPaste] = useState(false), made = madeAddress(card.id);
  const row = kids => <div data-testid="custom-step" style={{ marginTop: 12 }}><div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{kids}</div><Said a={a} />{made && a.said && <div style={{ marginTop: 10 }}><CopyAddress bare id={card.id} name={card.name} hint={made} onMade={a.newAddress} /></div>}</div>;
  if (f.stoppedAt) return row(<><button type="button" data-testid="custom-new-address" disabled={!!a.busy} title={a.busy ? WAIT : undefined} onClick={a.newAddress} style={small(solid)}>Make a new address</button><button type="button" data-testid="custom-start-again" disabled={!!a.busy} title={a.busy ? WAIT : undefined} onClick={a.startAgain} style={small(quiet)}>Start again</button></>);
  if (f.paused) return row(<button type="button" data-testid="custom-resume" disabled={!!a.busy} title={a.busy ? WAIT : undefined} onClick={a.resume} style={small(solid)}>{a.busy ? "Turning it on…" : "Turn it back on"}</button>);
  if (!f.onAt && !f.total) return <>{row(<><button type="button" data-testid="custom-address-open" onClick={onNew} style={small(quiet)}>{made ? "Copy the address" : "See the address"}</button><button type="button" data-testid="custom-paste" onClick={() => setPaste(true)} style={small(quiet)}>Paste a sample</button></>)}
    {paste && <PasteSample id={card.id} name={card.name} onClose={() => setPaste(false)} onDone={() => { setPaste(false); onNew(); }} />}</>;
  return a.said || a.error ? row(null) : null;
}

export default function CustomCard({ card, isAdmin, isReadOnly, version, onChanged, onFields }) {
  const can = isAdmin && !isReadOnly, a = useActs(card, () => { onChanged(); reload(); });
  const { data: d, error, reload } = useLiveRead("connections.custom", ["gift", "person", "fund"], () => (isAdmin ? apiFetch(customPath(card.id)) : Promise.resolve(null)), [card.id, version]);
  const [dialog, setDialog] = useState(""), [see, setSee] = useState("");
  const c = card.custom, made = madeAddress(card.id);
  const answer = (w, o) => a.act("answer", () => post(card.id, "/settle", { problem: w.problem, do: o.do, value: o.value }), r => cameWords(r.came) || "Answered.");
  const hers = d ? d.waiting.filter(w => !w.itself) : [], itself = d ? d.waiting.filter(w => w.itself) : [];
  const left = n => (n ? ` ${n} ${n === 1 ? "message still waits for an answer, isn't a gift yet and stays out" : "messages still wait for an answer, aren't gifts yet and stay out"}.` : "");
  const off = () => a.act("off", () => disconnect({ title: `Disconnect ${card.name}?`, keeps: `The private address stops at once. Every gift ${card.name} already sent stays in Steward.${left(hers.reduce((n, w) => n + w.messages, 0))}`, method: "DELETE", path: `/giving-sources/${encodeURIComponent(card.id)}` }, { call: apiFetch, ask: askConfirm }), s => s);
  const line = w => <Waiting key={w.problem} w={w} funds={d.funds} busy={!!a.busy} can={can} onAnswer={answer} onSee={setSee} onFields={onFields} />;
  const head = (t, s) => <div style={{ margin: "20px 0 8px" }}><h4 style={{ ...SERIF, fontSize: 20 }}>{t}</h4>{s && <div style={grey}>{s}</div>}</div>;
  return (
    <div data-testid="custom-card" data-id={card.id} style={{ marginTop: 10 }}>
      {c.onAt && <div data-testid="custom-figures" style={{ fontSize: 14, color: T.ink, lineHeight: 1.6 }}>
        {many(card.gifts30, "gift")}, <Figure variant="inline" kind="money" value={card.cents30 / 100} label={`Gifts from ${card.name}`} source={card.figureSource} why={false} /> in the last 30 days.</div>}
      {error && <div role="alert" style={{ ...grey, color: T.terraText }}>{errorMessage(error, "What waits did not load.")}</div>}
      {hers.length > 0 && <>{head("Waiting for you", "Nothing here is lost, and none of it is counted yet.")}<div data-testid="custom-waiting">{hers.map(line)}</div></>}
      {itself.length > 0 && <>{head("Waiting for a gift", "These settle by themselves when the gift they belong to arrives.")}<div data-testid="custom-waiting-itself">{itself.map(line)}</div></>}
      <SameGiftList sourceId={card.id} disabled={!can} version={version} onAnswered={() => { onChanged(); reload(); }} />
      <Said a={a} />
      {made && <div style={{ marginTop: 14, maxWidth: 640 }}><CopyAddress id={card.id} name={card.name} hint={made} onMade={a.newAddress} /></div>}
      {can && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", borderTop: "1px solid " + T.hair, marginTop: 16, paddingTop: 16 }}>
          <button type="button" data-testid="custom-fields-open" onClick={onFields} style={small(quiet)}>{c.onAt ? "Change the fields" : "Finish setting it up"}</button>
          {c.stoppedAt && <button type="button" data-testid="custom-start-again" disabled={!!a.busy} title={a.busy ? WAIT : undefined} onClick={a.startAgain} style={small(quiet)}>Start again</button>}
          <button type="button" data-testid="custom-new-address" disabled={!!a.busy} title={a.busy ? WAIT : undefined} onClick={a.newAddress} style={small(quiet)}>Make a new address</button>
          {c.onAt && (c.paused ? <button type="button" data-testid="custom-resume" disabled={!!a.busy} title={a.busy ? WAIT : undefined} onClick={a.resume} style={small(solid)}>Turn it back on</button> : <button type="button" data-testid="custom-pause" disabled={!!a.busy} title={a.busy ? WAIT : undefined} onClick={a.pause} style={small(quiet)}>Pause</button>)}
          <button type="button" data-testid="custom-disconnect" disabled={!!a.busy} title={a.busy ? WAIT : undefined} onClick={off} style={small(quiet)}>Disconnect</button>
      </div>}
      {can && <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginTop: 12, fontSize: 14 }}>
        <button type="button" data-testid="custom-paste" onClick={() => setDialog("paste")} style={words}>Paste a message</button>
        <button type="button" data-testid="custom-secret-open" onClick={() => setDialog("secret")} style={words}>{c.signed ? "Change the signing secret" : "Add a signing secret"}</button></div>}
      {see && <SeeMessage id={card.id} messageId={see} name={card.name} onClose={() => setSee("")} />}
      {dialog === "paste" && <PasteSample id={card.id} name={card.name} onClose={() => setDialog("")} onDone={(r, note) => { setDialog(""); a.setSaid(note || cameWords(r.came) || "Steward has the message."); onChanged(); reload(); }} />}
      {dialog === "secret" && <SigningSecret id={card.id} name={card.name} signed={c.signed} onClose={() => setDialog("")} onDone={signed => { setDialog(""); a.setSaid(signed ? "The signing secret is saved." : "The signing secret is off."); onChanged(); }} />}
    </div>);
}
