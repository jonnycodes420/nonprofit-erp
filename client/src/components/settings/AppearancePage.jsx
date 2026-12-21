// APPEAR-1 · SETTINGS › APPEARANCE. How Steward looks for the signed-in person, and nobody else: Light, Dark
// or Match my computer, the text size, motion, the dark inbox preview and the button in the corner. Each choice
// is on the page at once and saved as it is made (theme/theme.js). Donor pages and mail never read any of it.
import { useState } from "react";
import { T } from "../shared";
import { DARK, LIGHT } from "../../theme/tokens";
import { saveLook, useLook } from "../../theme/theme";
import { errorMessage } from "../../lib/domainError";
import { useAtlasName } from "../../lib/atlas";

const THEMES = [
  { id: "light", label: "Light", words: "Cream and white, ink text. The look you have today.", halves: [LIGHT] },
  { id: "dark", label: "Dark", words: "Warm black and brown with gold. Easier on the eyes at night.", halves: [DARK] },
  { id: "match", label: "Match my computer", words: "Light during the day, dark when your computer switches.", halves: [LIGHT, DARK] },
];
const SIZES = [["smaller", "Smaller"], ["standard", "Standard"], ["larger", "Larger"]];

// A drawing of the app in a theme's own colours, the same whichever theme she is in. Fixed sizes: it is a picture.
function Drawing({ halves }) {
  return <div aria-hidden="true" data-theme="light" style={{ display: "flex", height: 170, borderRadius: "11px 11px 0 0", overflow: "hidden", borderBottom: "1px solid " + T.bg3 }}>
    {halves.map((c, i) => {
      const dark = c === DARK, bar = dark ? c.inkFill : LIGHT.green650;
      const line = (w, col) => <span style={{ display: "block", height: 7, width: w, borderRadius: 4, background: col }}/>;
      return <div key={i} style={{ flex: 1, display: "flex", background: c.ground, minWidth: 0 }}>
        <div style={{ width: "24%", background: c.shell, padding: "12px 7px", display: "grid", gap: 6, alignContent: "start" }}>
          {["100%", "80%", "100%", "80%", "100%", "80%"].map((w, n) => <span key={n}>{line(w, n === 3 ? (dark ? LIGHT.gold500 : LIGHT.inkInverse) : bar)}</span>)}
        </div>
        <div style={{ flex: 1, padding: "12px 12px 0", display: "grid", gap: 8, alignContent: "start", minWidth: 0 }}>
          {line("50%", c.ink)}
          <span style={{ height: 32, borderRadius: 7, background: c.inkFill }}/>
          <span style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 6 }}>
            {[0, 1, 2].map(n => <span key={n} style={{ height: 36, borderRadius: 5, background: c.white, border: "1px solid " + c.bg3 }}/>)}
          </span>
          {line("70%", c.ink3)}
          <span style={{ height: 14, width: "38%", borderRadius: 4, background: LIGHT.greenDk }}/>
        </div>
      </div>;
    })}
  </div>;
}

function Row({ title, words, children }) {
  return <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap", borderTop: "1px solid " + T.bg3, padding: "16px 0" }}>
    <div style={{ flex: "1 1 260px", minWidth: 0 }}>
      <div style={{ fontSize: 14.5, fontWeight: 700, color: T.ink }}>{title}</div>
      <div style={{ fontSize: 13, color: T.ink3, marginTop: 3 }}>{words}</div>
    </div>
    {children}
  </div>;
}

function Switch({ on, label, testid, onChange }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} data-testid={testid} onClick={() => onChange(!on)}
    style={{ width: 44, height: 26, borderRadius: 99, border: "1px solid " + (on ? T.greenDk : T.ink3), background: on ? T.greenDk : T.bg3, padding: 0, position: "relative", cursor: "pointer", flexShrink: 0 }}>
    <span style={{ position: "absolute", top: 2, left: on ? 20 : 2, width: 20, height: 20, borderRadius: "50%", background: T.onFill, transition: "left .15s" }}/>
  </button>;
}

export default function AppearancePage() {
  const look = useLook(), atlas = useAtlasName();
  const [bad, setBad] = useState("");
  const pick = patch => { setBad(""); saveLook(patch).catch(e => setBad(errorMessage(e, "That did not save, so it was put back. Try again."))); };
  return <div data-testid="appearance" style={{ maxWidth: 940 }}>
    <h2 style={{ fontFamily: "var(--font-serif)", fontSize: 24, fontWeight: 400, color: T.ink, margin: "0 0 8px" }}>Appearance</h2>
    <p style={{ fontSize: 14.5, lineHeight: 1.6, color: T.ink3, margin: "0 0 18px", maxWidth: 640 }}>
      How Steward looks for you. This is yours alone: everyone on your team picks their own. Donor pages, emails and receipts keep your organization's look either way.</p>
    <div role="radiogroup" aria-label="Theme" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,240px),1fr))", gap: 16, marginBottom: 24 }}>
      {THEMES.map(t => {
        const on = look.theme === t.id;
        return <button key={t.id} type="button" role="radio" aria-checked={on} data-testid={"theme-" + t.id} onClick={() => pick({ theme: t.id })}
          style={{ textAlign: "left", padding: 0, borderRadius: 14, background: T.white, border: "1px solid " + (on ? T.greenLine : T.bg3), boxShadow: on ? "0 0 0 2px " + T.greenLine : "none", cursor: "pointer", fontFamily: "inherit", display: "flex", flexDirection: "column" }}>
          <Drawing halves={t.halves}/>
          <span style={{ display: "flex", gap: 12, padding: "14px 16px 18px" }}>
            <span aria-hidden="true" style={{ width: 18, height: 18, borderRadius: "50%", border: "2px solid " + (on ? T.greenLine : T.ink3), display: "grid", placeItems: "center", flexShrink: 0, boxSizing: "border-box" }}>
              {on && <span style={{ width: 8, height: 8, borderRadius: "50%", background: T.greenLine }}/>}</span>
            <span>
              <span style={{ display: "block", fontSize: 15, fontWeight: 700, color: T.ink }}>{t.label}</span>
              <span style={{ display: "block", fontSize: 13, lineHeight: 1.45, color: T.ink3, marginTop: 4 }}>{t.words}</span>
            </span>
          </span>
        </button>;
      })}
    </div>
    <Row title="Text size" words="Bigger text everywhere in Steward, without zooming the browser.">
      <div role="radiogroup" aria-label="Text size" style={{ display: "flex", border: "1px solid " + T.bg3, borderRadius: 9, overflow: "hidden", background: T.white }}>
        {SIZES.map(([id, label]) => {
          const on = look.textSize === id;
          return <button key={id} type="button" role="radio" aria-checked={on} data-testid={"text-" + id} onClick={() => pick({ textSize: id })}
            style={{ border: "none", padding: "9px 14px", fontSize: 13.5, fontWeight: on ? 700 : 500, fontFamily: "inherit", cursor: "pointer", background: on ? T.ink : "transparent", color: on ? T.bg : T.ink }}>{label}</button>;
        })}
      </div>
    </Row>
    <Row title="Reduce motion" words="Turn off slide-ins and fades.">
      <Switch on={look.reduceMotion} label="Reduce motion" testid="reduce-motion" onChange={v => pick({ reduceMotion: v })}/>
    </Row>
    <Row title="Dark mode for email previews" words="Show how your emails look in a donor's dark-mode inbox while you edit.">
      <Switch on={look.darkEmailPreview} label="Dark mode for email previews" testid="dark-email-preview" onChange={v => pick({ darkEmailPreview: v })}/>
    </Row>
    <Row title={`Ask ${atlas} button`} words="Keep the button in the corner of every page.">
      <Switch on={look.askButton} label={`Ask ${atlas} button`} testid="ask-button" onChange={v => pick({ askButton: v })}/>
    </Row>
    <p role="status" data-testid="appearance-status" style={{ fontSize: 13, color: bad ? T.ink : T.ink3, margin: "8px 0 0", ...(bad ? { borderLeft: "3px solid " + T.mark, paddingLeft: 10 } : null) }}>{bad || "Saves as you change it."}</p>
  </div>;
}
