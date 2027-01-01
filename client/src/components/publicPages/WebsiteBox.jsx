// publicPages/WebsiteBox.jsx · FIX-322 item 2. ONE BOX: "PUT THIS PAGE ON YOUR WEBSITE".
//
// Opened by "Add to your website" on every giving, membership and volunteer page's card, on every screen that shows one
// (Communications, Fundraising, Memberships, Settings). What to paste, what the page will show while it isn't open, and
// the address for its QR code all come from GET /public-pages/website/:id (server/give/websiteBox.js).
import { useEffect, useRef, useState } from "react";
import { T, Modal } from "../shared";
import { QrCodeBlock } from "../ShareBlocks";
import { primaryBtn, quietBtn, useRead } from "./ppParts";

const BUILDERS = [["WordPress", "add a \"Custom HTML\" block."], ["Squarespace", "add a \"Code\" block."], ["Wix", "add \"Embed Code\", then \"Embed HTML\"."]];
const TOPICS = ["org"];
const plain = { background: "none", border: "none", padding: 0, fontSize: 14, color: T.ink2, cursor: "pointer", fontFamily: "inherit", textDecoration: "underline", textUnderlineOffset: 3, textAlign: "left" };
const label = { fontSize: 14, fontWeight: 700, color: T.ink };

function Code({ text, copyWords, testid, primary = false }) {
  const [done, setDone] = useState(false);
  const area = useRef(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 2000); }
    catch { area.current?.focus(); area.current?.select(); }   // the browser kept the clipboard: it is selected, ready to copy by hand
  };
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "stretch", flexWrap: "wrap" }}>
      <textarea ref={area} readOnly data-testid={testid} aria-label="What to paste on your website" value={text} rows={text.length > 110 ? 5 : 3} onFocus={e => e.target.select()}
        style={{ flex: "1 1 300px", minWidth: 0, boxSizing: "border-box", resize: "none", background: T.bg, border: "1px solid " + T.bg3, borderRadius: 10, padding: "10px 12px", fontSize: 13, lineHeight: 1.5, color: T.ink, fontFamily: "ui-monospace,SFMono-Regular,Menlo,monospace", wordBreak: "break-all" }} />
      <button type="button" data-testid={`${testid}-copy`} onClick={copy} style={{ ...(primary ? primaryBtn : quietBtn), padding: "10px 18px" }}>{done ? "Copied" : copyWords}</button>
    </div>
  );
}

export default function WebsiteBox({ id, onClose, qrUrl = "", filenameBase = "page" }) {
  const [r] = useRead(`/public-pages/website/${encodeURIComponent(id)}`, TOPICS);
  const [other, setOther] = useState(false), [look, setLook] = useState(false), [qr, setQr] = useState(false);
  const seen = useRef(null);
  useEffect(() => { if (look) seen.current?.scrollIntoView({ block: "nearest" }); }, [look]);
  const d = r.data, volunteers = d?.kind === "volunteers";
  const where = volunteers ? "the sign-up form" : d?.kind === "membership" ? "your levels" : "the form";
  return (
    <Modal onClose={onClose} title="Put this page on your website" width={560}
      footer={<div style={{ display: "flex", justifyContent: "space-between", gap: 10, width: "100%", flexWrap: "wrap" }}>
        {d ? <button type="button" data-testid="website-look" aria-expanded={look} onClick={() => setLook(v => !v)} style={quietBtn}>{look ? "Hide how it will look" : "See how it will look"}</button> : <span />}
        <button type="button" onClick={onClose} style={quietBtn}>Done</button>
      </div>}>
      <div data-testid="website-box" data-kind={d?.kind || ""} style={{ display: "grid", gap: 14 }}>
        {!d ? <p role="status" style={{ margin: 0, fontSize: 14, color: T.ink3 }}>{r.loading ? "Loading…" : r.err}</p> : <>
          <p style={{ margin: 0, fontSize: 14, color: T.ink2, lineHeight: 1.55 }}>
            Copy this one line and paste it where {where} should appear.{d.takesPayment ? " Payment opens on Stripe's secure page." : ""}
          </p>
          {d.notOpen && <div role="status" data-testid="website-not-open" style={{ fontSize: 14, color: T.ink, lineHeight: 1.5, background: T.bg, borderLeft: "3px solid " + T.gold500, borderRadius: 8, padding: "8px 12px" }}>{d.notOpen}</div>}
          <Code text={d.line || d.iframe} copyWords="Copy the line" testid="website-line" primary />
          <div style={{ borderTop: "1px solid " + T.hair, paddingTop: 14, display: "grid", gap: 6 }}>
            <div style={label}>Where to paste it</div>
            {BUILDERS.map(([name, how]) => <div key={name} style={{ fontSize: 14, color: T.ink }}>{name}: {how}</div>)}
          </div>
          {d.line && <button type="button" data-testid="website-other" aria-expanded={other} onClick={() => setOther(v => !v)} style={plain}>My website builder won't accept it</button>}
          {d.line && other && <div style={{ display: "grid", gap: 8 }}>
            <div style={{ fontSize: 14, color: T.ink2, lineHeight: 1.5 }}>Paste this instead. It can't size itself, so change the height if part of the page is cut off.</div>
            <Code text={d.iframe} copyWords="Copy this" testid="website-iframe" />
          </div>}
          <button type="button" data-testid="website-qr" aria-expanded={qr} onClick={() => setQr(v => !v)} style={plain}>Get a QR code for this page</button>
          {qr && <QrCodeBlock url={qrUrl || d.pageUrl} filenameBase={filenameBase} />}
          {look && <div ref={seen} style={{ background: T.bg, borderRadius: 12, padding: 12 }}>
            <iframe data-testid="website-preview" src={d.previewUrl} title="How it will look on your website" sandbox="allow-scripts allow-same-origin allow-forms"
              style={{ width: "100%", height: 560, border: 0, display: "block", background: "transparent" }} />
          </div>}
        </>}
      </div>
    </Modal>
  );
}
