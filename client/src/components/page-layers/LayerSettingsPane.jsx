// page-layers/LayerSettingsPane.jsx · DONOR-2 item 1. THE RIGHT PANE: ONLY THE SELECTED LAYER'S SETTINGS.
//
// What is selected (in Layers, or by a click on the page) shows its name and
// where it sits ("Top photo and headline › Headline"), then only the settings
// that belong to it: each settings key the layer names (shared/pageLayers.js)
// is drawn by the editor's own `pick(key)`, so a setting has one control in one
// place. A part from Brand says so, with Edit Brand (BrandSheet.jsx). With nothing selected,
// the page's own settings (its look and theme). The list "Before you publish"
// closes the pane, always.
//
// node:   { id, name, section, locked, brand, settings } or null
// pick:   key => element | null
// page:   what shows with nothing selected
// check, onHide: PrePublishList's
import { useState, Children, cloneElement, isValidElement } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";
import { paneInput, paneLabel, paneNote, paneBtn } from "../email-builder/controls";
import { EditBrandButton } from "../BrandSheet";
import PrePublishList from "./PrePublishList";

const SCROLL = { flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", paddingBottom: 40 };
// The part of Brand each layer reads, so Edit Brand opens on it.
const BRAND_FIELD = { "footer.logo": "logo", "footer.tax": "tax", "footer.contact": "reply" };

// Open every folding section the pane shows: a selected layer's settings are the point of it.
const opened = el => (isValidElement(el) && el.props && "defaultOpen" in el.props ? cloneElement(el, { defaultOpen: true }) : el);

export default function LayerSettingsPane({ node, pick, page, check, onHide, onClear, onBrand }) {
  const keys = node ? Array.from(new Set(node.settings || [])) : [];
  const parts = keys.map(k => ({ k, el: pick(k) })).filter(x => x.el);
  return (
    <div data-testid="layer-settings" style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div style={SCROLL}>
        {node ? (
          <div style={{ padding: "14px 16px 6px" }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
              <div style={paneLabel}>Selected</div>
              <span style={{ flex: 1 }} />
              {node.section && <span data-testid="layer-settings-crumb" style={{ fontSize: 12, color: T.ink3 }}>{node.section} › {node.name}</span>}
            </div>
            <div data-testid="layer-settings-name" style={{ fontFamily: "'DM Serif Display',Georgia,serif", fontSize: 19, margin: "4px 0 10px" }}>{node.name}</div>
            {node.locked && (
              <div data-testid="layer-settings-brand" style={{ ...paneNote, background: T.bg, borderRadius: 8, padding: "9px 11px", marginBottom: 10 }}>
                {node.brand || !(node.parts || []).length ? "This comes from Brand, so it changes on every page and email at once." : "Your logo, tax line and questions email come from Brand, so they change on every page and email at once."}
                <div style={{ marginTop: 8 }}><EditBrandButton key={node.id} field={BRAND_FIELD[node.id] || "logo"} onChanged={onBrand} /></div>
              </div>
            )}
            {parts.map(({ k, el }) => <div key={k} data-setting={k}>{Children.map(el, opened)}</div>)}
            {!parts.length && !node.locked && <div style={paneNote}>Type in the page to change this part's words.</div>}
            <button type="button" data-testid="layer-settings-clear" onClick={onClear} style={{ ...paneBtn, marginTop: 10 }}>Done</button>
          </div>
        ) : (
          <div style={{ padding: "14px 16px 6px" }}>
            <div style={paneLabel}>This page</div>
            <div style={{ ...paneNote, margin: "6px 0 10px" }}>Click any words on the page, or a layer on the left, to change it.</div>
            {Children.map(page, opened)}
          </div>
        )}
        <PrePublishList check={check} onHide={onHide} />
      </div>
    </div>
  );
}

// A page's words in the right pane, with "Ask Steward" for shorter ones. Steward
// only drafts: nothing changes until a suggestion is clicked (POST /email-headlines,
// the email editor's same drafting, through the AI switch; template words with AI off).
export function PageWordsField({ label, value, onChange, multiline = false, ask = null, testid, placeholder }) {
  const [sug, setSug] = useState(null);   // { loading } | { options, sentence, source }
  const run = async () => {
    setSug({ loading: true });
    try {
      const r = await apiFetch("/email-headlines", { method: "POST", body: JSON.stringify({ heading: value || "", kind: ask }) });
      setSug({ options: Array.isArray(r.options) ? r.options : [], sentence: r.sentence || "", source: r.source });
    } catch (e) { setSug({ options: [], sentence: (e && (e.sentence || e.message)) || "Steward could not suggest words just now." }); }
  };
  const Box = multiline ? "textarea" : "input";
  return (
    <div style={{ marginBottom: 12 }}>
      <label style={{ display: "block", fontSize: 12, color: T.ink3, margin: "0 0 4px" }}>{label}</label>
      <Box data-testid={testid} aria-label={label} value={value || ""} placeholder={placeholder} onChange={e => onChange(e.target.value)}
        style={{ ...paneInput, ...(multiline ? { minHeight: 70, resize: "vertical", lineHeight: 1.45 } : {}) }} />
      {ask && (
        <>
          <button type="button" data-testid={(testid || "words") + "-ask"} onClick={run} disabled={!String(value || "").trim() || !!(sug && sug.loading)}
            title={!String(value || "").trim() ? "Type some words first, then Steward can offer shorter ones." : undefined}
            style={{ ...paneBtn, width: "100%", marginTop: 8, borderStyle: "dashed", textAlign: "left", whiteSpace: "normal", lineHeight: 1.35 }}>
            ✨ Ask Steward for three shorter {ask === "lede" ? "versions" : "headlines"}
          </button>
          {sug && sug.loading && <div style={{ ...paneNote, marginTop: 6 }}>Steward is drafting…</div>}
          {sug && !sug.loading && (
            <div data-testid={(testid || "words") + "-options"} data-source={sug.source || ""} style={{ marginTop: 8 }}>
              <div style={paneNote}>{sug.sentence}</div>
              {sug.options.map(o => (
                <button key={o} type="button" data-testid={(testid || "words") + "-option"} onClick={() => { onChange(o); setSug(null); }}
                  style={{ display: "block", width: "100%", textAlign: "left", border: "1px solid " + T.bg3, background: T.white, borderRadius: 8, padding: "7px 10px", marginTop: 6, fontSize: 13, cursor: "pointer", fontFamily: "inherit", color: T.ink }}>{o}</button>
              ))}
              {!sug.options.length && <div style={{ ...paneNote, marginTop: 6 }}>These words are already short.</div>}
              <button type="button" style={{ ...paneBtn, marginTop: 8 }} onClick={() => setSug(null)}>Keep mine</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
