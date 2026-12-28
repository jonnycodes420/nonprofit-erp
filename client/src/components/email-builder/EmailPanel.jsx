// email-builder/EmailPanel.jsx · DONOR-3 item 2 and 4. THE RIGHT PANEL, BELOW THE SELECTION.
//
// The top of the right panel is the selected layer's own settings (HeadlineSettings
// for the Opening's headline; BlockSettings for anything else). Below it, ALWAYS:
//   This email      its look (Classic, Evening, Morning, Editorial, Bold), where its
//                   button goes (a real page from Public pages), who it sends from
//   Who it goes to  the count as a <Figure> that opens the people, and how many can't
//                   receive it and why
//   Before it sends the receipt line is true, every field has a value or its named
//                   fallback, the gift amount is the real gift (shared/emailPreSend.js).
//                   A false receipt line holds Send; a fallback only warns.
import { useState } from "react";
import { T, Spin } from "../shared";
import { apiFetch } from "../../api";
import { useLiveRead } from "../../lib/liveRead";
import { Figure } from "../Figure";
import { Sec, Segmented, paneInput, paneBtn, paneNote, paneLabel } from "./controls";
import { LOOKS, LOOK_LABEL, LOOK_SENTENCE, lookPalette, lookHeadline } from "../../../../shared/emailLooks.js";

const SIZE = [{ id: "S", label: "S" }, { id: "M", label: "M" }, { id: "L", label: "L" }];
const ALIGN = [{ id: "left", label: "Left" }, { id: "center", label: "Center" }];
const STATE = {
  ok: { mark: "✓", color: T.greenText, label: "True" },
  warn: { mark: "!", color: T.brassText || T.gold, label: "To know" },
  block: { mark: "✕", color: T.ink, label: "Holds Send" },
  none: { mark: "–", color: T.ink3, label: "Not in this email" },
};
// The look swatches: each look's page and card, small, read from the one palette the email renders with.
const SWATCH = Object.fromEntries(LOOKS.map(id => [id, [lookPalette(id).page, lookPalette(id).card]]));

// Who it sends from: the org's sending identity, in its one sentence (FromLine's).
export function useSendsFrom(given = null) {
  // Live: a sending domain set up in Settings shows here without reopening the email.
  const { data: id, error } = useLiveRead("email.sends-from", ["org"], () => (given ? Promise.resolve(null) : apiFetch("/org/sending-domain")), [!!given]);
  if (given) return given;
  if (id === undefined && !error) return null;
  return (id && id.sentence) || "Your organization's name, from Steward's sending address, until your own domain is set up in Settings.";
}
// A campaign's audience line (segment-preview's) as Who it goes to.
export function whoOfAudience(seg) {
  const aud = seg && seg.audience;
  if (!aud) return null;
  const cannot = aud.total - aud.sendable;
  return { count: aud.sendable, noun: aud.noun, source: seg.whoSource || null, cannotCount: cannot,
    reasons: aud.groups.map(g => g.sentence).join(", ") };   // each with its own count: "14 have no email address, 1,105 wait until…"
}

// THE HEADLINE: its words, its gold italic part, size, alignment, and three shorter ones.
export function HeadlineSettings({ b, set, say, readOnly, look = "classic" }) {
  const lookAlign = lookHeadline(look).align || "center";   // what the email does when the headline sets nothing
  const [ask, setAsk] = useState(null);   // { loading } | { options, sentence, source }
  const shorter = async () => {
    setAsk({ loading: true });
    try {
      const r = await apiFetch("/email-headlines", { method: "POST", body: JSON.stringify({ heading: b.heading || "", accent: b.accent || "" }) });
      setAsk({ options: r.options || [], sentence: r.sentence || "", source: r.source });
    } catch (e) { setAsk(null); say((e && (e.sentence || e.message)) || "Steward could not suggest headlines just now."); }
  };
  return (
    <div data-testid="headline-settings">
      <Sec title="Words">
        <textarea data-testid="headline-words" aria-label="The headline's words" style={{ ...paneInput, minHeight: 54, resize: "vertical" }} value={b.heading || ""}
          onChange={e => set({ heading: e.target.value }, "heading")} />
      </Sec>
      <Sec title="Gold italic part">
        <input data-testid="headline-accent" aria-label="The gold italic part" style={paneInput} value={b.accent || ""} placeholder="Words after the headline, in your accent color"
          onChange={e => set({ accent: e.target.value || undefined }, "accent")} />
        <div style={{ ...paneNote, marginTop: 6 }}>Shown after the headline in italics, in your brand&rsquo;s accent color (or your band, where the accent would be hard to read).</div>
      </Sec>
      <Sec>
        <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          <div><div style={{ ...paneLabel, marginBottom: 5 }}>Size</div>
            <Segmented testid="headline-size" label="Size" options={SIZE} value={b.headSize || "M"} onChange={v => set({ headSize: v === "M" ? undefined : v }, "headSize")} /></div>
          <div><div style={{ ...paneLabel, marginBottom: 5 }}>Align</div>
            <Segmented testid="headline-align" label="Align" options={ALIGN} value={b.headAlign || lookAlign} onChange={v => set({ headAlign: v === lookAlign ? undefined : v }, "headAlign")} /></div>
        </div>
      </Sec>
      {!readOnly && (
        <Sec>
          <button type="button" data-testid="headline-ask" style={{ ...paneBtn, width: "100%", whiteSpace: "nowrap", fontSize: 12, padding: "8px 8px", overflow: "hidden", textOverflow: "ellipsis", boxSizing: "border-box" }} onClick={shorter} disabled={!!(ask && ask.loading) || !String(b.heading || "").trim()}
            title={!String(b.heading || "").trim() ? "Write a headline first" : ask && ask.loading ? "Steward is drafting" : "Three shorter versions of your headline; nothing changes until you pick one"}>
            ✨ Ask Steward for three shorter headlines
          </button>
          {ask && ask.loading && <div style={{ padding: 8 }}><Spin /></div>}
          {ask && !ask.loading && (
            <div data-testid="headline-options" data-source={ask.source} style={{ marginTop: 8 }}>
              <div style={paneNote}>{ask.sentence}</div>
              {ask.options.map(o => (
                <button key={o} type="button" data-testid="headline-option" onClick={() => { set({ heading: o, accent: undefined }, "heading"); setAsk(null); say("Headline changed. Undo puts yours back."); }}
                  style={{ display: "block", width: "100%", textAlign: "left", border: "1px solid " + T.bg3, background: T.white, borderRadius: 8, padding: "7px 10px", marginTop: 6, fontSize: 13, cursor: "pointer", fontFamily: "inherit", color: T.ink }}>{o}</button>
              ))}
              {!ask.options.length && <div style={{ ...paneNote, marginTop: 6 }}>Your headline is already short.</div>}
              <button type="button" style={{ ...paneBtn, marginTop: 8 }} onClick={() => setAsk(null)}>Keep mine</button>
            </div>
          )}
        </Sec>
      )}
    </div>
  );
}

// look / lookFrom: the preview's (lookOf / lookSource). pages: the org's giving pages.
// button: the email's give button (or first button) block, or null. who: the owner's
// { count, source, cannot: [{ count, sentence }], sentence } or { sentence } alone.
export function ThisEmail({ look, lookFrom, onLook, pages, button, onButtonPage, sendsFrom, who, checks, readOnly }) {
  const live = (pages || []).filter(p => (p.page_kind || "give") === "give");
  const pageNow = button && button.pageId ? live.find(p => p.id === button.pageId) : null;
  return (
    <div data-testid="this-email">
      <Sec title="This email" testid="this-email-look">
        <div style={{ ...paneLabel, fontSize: 10.5, marginBottom: 5 }}>Look</div>
        <div role="radiogroup" aria-label="The email's look" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {LOOKS.map(id => (
            <button key={id} type="button" role="radio" aria-checked={look === id} title={LOOK_SENTENCE[id]} disabled={readOnly} data-testid={"email-look-" + id} onClick={() => onLook(id)}
              style={{ display: "inline-flex", alignItems: "center", gap: 5, border: "1px solid " + (look === id ? T.greenLine : T.bg3), boxShadow: look === id ? `0 0 0 1px ${T.greenLine}` : "none",
                background: T.white, color: T.ink, borderRadius: 8, padding: "4px 8px", fontSize: 12, fontWeight: 600, cursor: readOnly ? "not-allowed" : "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>
              <span aria-hidden="true" style={{ width: 14, height: 14, borderRadius: 4, background: SWATCH[id][0], border: "1px solid " + T.bg3, position: "relative", overflow: "hidden" }}>
                <span style={{ position: "absolute", inset: "3px 3px 0", background: SWATCH[id][1], borderRadius: "2px 2px 0 0" }} /></span>
              {LOOK_LABEL[id]}
            </button>
          ))}
        </div>
        <div data-testid="email-look-sentence" style={{ ...paneNote, marginTop: 6 }}>
          {LOOK_LABEL[look] || "Classic"}{lookFrom === "page" ? ", like the page that took the gift." : "."} {LOOK_SENTENCE[look] || ""}
          {lookFrom === "page" && " Pick a look here to set this email's own."}
        </div>

        {button && <>
          <div style={{ ...paneLabel, fontSize: 10.5, margin: "12px 0 5px" }}>Button goes to</div>
          <select data-testid="email-button-page" aria-label="Where the button goes" disabled={readOnly} style={paneInput} value={button.pageId || ""}
            onChange={e => onButtonPage(e.target.value || null)}>
            <option value="">{button.url ? "The address typed on the button" : "Your main giving page"}</option>
            {live.map(p => <option key={p.id} value={p.id}>{p.title}{p.status && p.status !== "published" ? ` (${p.status})` : ""}</option>)}
          </select>
          {!live.length && <div style={{ ...paneNote, marginTop: 6 }}>Your giving pages show here once one is made in Communications.</div>}
          {pageNow && <div style={{ ...paneNote, marginTop: 6 }}>The {pageNow.title} page. If its address changes, the button follows it.</div>}
        </>}

        <div style={{ ...paneLabel, fontSize: 10.5, margin: "12px 0 5px" }}>Sends from</div>
        <div data-testid="email-sends-from" style={paneNote}>{sendsFrom || "Checking…"}</div>
      </Sec>

      <Sec title="Who it goes to" testid="email-who-card">
        {who && who.count != null ? (
          <div style={{ fontSize: 13, color: T.ink, lineHeight: 1.55 }}>
            <b><Figure variant="inline" kind="count" value={who.count} label="Who it goes to" definition="The people this email goes to when it is sent, each decided the way the send decides."
              source={who.source ? { key: who.source.key, params: { segment: JSON.stringify(who.source.segment || {}), part: "reach", ...(who.source.donorOnlyCopy ? { donorOnlyCopy: true } : {}), ...(who.source.asksForGift ? { asksForGift: true } : {}) } } : null}
              figureKey="email-who-reach" why={false} /></b> {who.noun || "people"}{who.sentence ? ` ${who.sentence}` : ""}.
            {who.cannotCount > 0 && (
              <div data-testid="email-who-cannot" style={{ ...paneNote, marginTop: 6 }}>
                <Figure variant="inline" kind="count" value={who.cannotCount} label="Can't receive it" definition="The people this email is for who can't receive it, each with the reason."
                  source={who.source ? { key: who.source.key, params: { segment: JSON.stringify(who.source.segment || {}), part: "cannot", ...(who.source.donorOnlyCopy ? { donorOnlyCopy: true } : {}), ...(who.source.asksForGift ? { asksForGift: true } : {}) } } : null}
                  figureKey="email-who-cannot" why={false} /> more can&rsquo;t receive it: {who.reasons}.
              </div>
            )}
          </div>
        ) : <div data-testid="email-who-sentence" style={paneNote}>{who && who.sentence ? who.sentence : "Counting…"}</div>}
      </Sec>

      <BeforeItSends checks={checks} />
    </div>
  );
}

export function BeforeItSends({ checks }) {
  const list = (checks || []).filter(c => c.state !== "none");
  const held = list.some(c => c.state === "block");
  return (
    <Sec title="Before it sends" testid="before-it-sends">
      {!checks ? <div style={paneNote}>Checking…</div> : !list.length ? <div style={paneNote}>Nothing to check: no receipt line, no personal fields, no gift amount.</div> : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {list.map(c => {
            const s = STATE[c.state] || STATE.none;
            return (
              <div key={c.key} data-testid={"presend-" + c.key} data-state={c.state} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 12.5, lineHeight: 1.5, color: T.ink,
                ...(c.state === "block" ? { background: T.gold50, border: "1px solid " + T.gold300, borderRadius: 8, padding: "8px 10px" } : {}) }}>
                <span aria-label={s.label} style={{ flexShrink: 0, width: 16, height: 16, borderRadius: 99, border: "1.5px solid " + s.color, color: s.color, fontSize: 10, fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center", marginTop: 1 }}>{s.mark}</span>
                <span>{c.sentence}</span>
              </div>
            );
          })}
        </div>
      )}
      {held && <div data-testid="presend-held" style={{ ...paneNote, marginTop: 8, color: T.ink }}>Send waits until the line above is true.</div>}
    </Sec>
  );
}
