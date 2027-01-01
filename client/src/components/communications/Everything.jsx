// communications/Everything.jsx · COMMS-4 item 2. EVERYTHING YOU'VE MADE: PAGES AND EMAILS IN ONE GRID.
//
// Pages come from GET /public-pages (Money states each one's picture, state, figures and editor) and
// emails from GET /communications/made (server/outreach/made.js). A card is a picture, a name, its
// state, one line from its own rows (each number a <Figure>) and the buttons that open it. Above
// the grid, one sentence from those same rows and one step (WHY-1); when neither read gives a fact
// to say, there is no sentence.
import { LIGHT } from "../../theme/tokens";
import { useMemo, useState } from "react";
import { saveFile } from "../../lib/saveFile";
import { T, Modal } from "../shared";
import { Figure } from "../Figure";
import { SkeletonPage } from "../Skeleton";
import { orgWhen } from "../../lib/orgClock";
import { displayOrgDate } from "../../lib/orgDay";
import { openTarget } from "../../lib/openTarget";
import { askCampaign } from "../../lib/openCampaign";
import { PagePicture, EmailPicture } from "../publicPages/PagePicture";
import { mayEditPage } from "../../lib/pageEditor";
import { Failed, InkBanner, MediumTag, Pill, StatePill, h2, inp, pillSelect, primaryBtn, quietBtn, softCard, textBtn, useRead } from "../publicPages/ppParts";
import { segLabel } from "./SegmentPicker";
import PrintedLetters from "../letters/PrintedLetters";
import WebsiteBox from "../publicPages/WebsiteBox";   // FIX-322
import OpenThumb from "../publicPages/OpenThumb";   // DONOR-4 item 4: the picture opens the page or email

const BACK = "/app/communications";
const ON_A_WEBSITE = ["giving", "p2p", "membership", "volunteers"];   // the pages that can be put on her own website (server/give/websiteBox.js)
const KINDS = [
  { key: "giving", label: "Giving pages" }, { key: "thanks", label: "Thank-yous" }, { key: "appeals", label: "Appeals" },
  { key: "membership", label: "Membership" }, { key: "volunteers", label: "Volunteers" }, { key: "events", label: "Events" },
  { key: "receipts", label: "Receipts" }, { key: "letters", label: "Letters", whenAny: true }, { key: "p2p", label: "Peer to peer", whenAny: true },
];
const STATES = [["", "State: any"], ["live", "Live"], ["scheduled", "Scheduled"], ["draft", "Draft"], ["sent", "Sent"], ["waiting", "Not open yet"], ["ended", "Ended"]];
const STATE_WORD = { live: "Live", scheduled: "Scheduled", draft: "Draft", sent: "Sent", waiting: "Not open yet" };
const STATE_ORDER = { live: 0, scheduled: 0, waiting: 0, draft: 1, sent: 2, ended: 3 };
const KIND_ORDER = ["giving", "appeals", "thanks", "membership", "volunteers", "events", "p2p", "receipts", "letters"];
// In the order a donor sees them: the page after the gift, the email, the statement in January.
const THANKS_ORDER = it => (it.medium === "page" ? 0 : it.typeKey === "year_end" ? 3 : it.source === "auto" ? 2 : 1);
// A title inside a sentence: in quotes, without the full stop it may end in.
const plain = s => `\u201c${String(s || "").replace(/[.!?]+$/, "")}\u201d`;

const pageItem = r => ({ ...r, key: `${r.kind}:${r.id}`, medium: "page", kinds: [r.kind], words: r.statusWords });
const emailItem = e => ({ ...e, key: e.id, words: e.words || STATE_WORD[e.status] });

export const emailPicturePath = e => (e.source === "template" ? `/communications/picture/template/${encodeURIComponent(e.templateId)}`
  : e.source === "campaign" ? `/communications/picture/campaign/${encodeURIComponent(e.campaignId)}`
  : e.source === "auto" ? `/mail-types/${encodeURIComponent(e.typeKey)}/preview`
  : `/email-templates/starters/${encodeURIComponent(e.starterKey)}/picture`);

const Num = ({ f, kind = "count", label, k }) => <Figure variant="inline" kind={kind} whole value={f.value} label={label} source={f.source} figureKey={k} why={false} />;

// The one line under a name: the rows that make it, or why it isn't open.
function Line({ it }) {
  if (it.medium === "page") {
    const figs = [it.figure, it.also].filter(f => f && f.value > 0);
    if (!figs.length) return it.why || it.note || "Nothing has come in through it yet.";
    return figs.map((f, i) => <span key={i}>{i ? " · " : ""}<Num f={f} kind={f.measure === "money" ? "money" : "count"} label={f.label} k={`made.${it.kind}${i}`} /> {f.label}</span>);
  }
  if (it.source === "auto") return <>{it.line}{it.sent && it.sent.value > 0 ? <> <Num f={it.sent} label={`${it.title}, sent`} k="made.auto" /> sent.</> : null}</>;
  if (it.source === "campaign" && it.status === "scheduled") return <>Goes to {it.people ? <><Num f={it.people} label={`Who ${it.title} goes to`} k="made.reach" /> people</> : segLabel(it.segment)} {orgWhen(it.when)}</>;
  if (it.source === "campaign" && it.status === "sent") return <>{it.people ? <><Num f={it.people} label={`Emails ${it.title} sent`} k="made.sent" /> sent</> : "Sent"}{it.openRate != null ? ` · ${it.openRate}% opened` : ""}{it.when ? ` · ${displayOrgDate(it.when)}` : ""}</>;
  if (it.source === "campaign") return `For ${segLabel(it.segment).charAt(0).toLowerCase() + segLabel(it.segment).slice(1)}. Nothing goes until you press Send.`;
  return <>{it.line}{it.savedAt ? ` Last changed ${displayOrgDate(it.savedAt)}.` : ""}</>;
}

function CopyLink({ link }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setDone(true); setTimeout(() => setDone(false), 1800); }
    catch { window.prompt("Copy this link", link); }
  };
  return <button type="button" data-act="copy" style={textBtn} onClick={copy}>{done ? "Copied" : "Copy link"}</button>;
}

// The picture the page already drew, as bytes to save.
const pngOf = url => new Blob([Uint8Array.from(atob(url.split(",")[1]), c => c.charCodeAt(0))], { type: "image/png" });

function QrModal({ it, onClose }) {
  const [src, setSrc] = useState("");
  useState(() => { import("qrcode").then(m => (m.default || m).toDataURL(it.link, { width: 640, margin: 2, color: { dark: LIGHT.ink, light: LIGHT.white } })).then(setSrc).catch(() => setSrc("failed")); });
  return (
    <Modal onClose={onClose} title={`QR code for ${it.title}`} width={400}>
      {src === "failed" ? <p style={{ fontSize: 14, color: T.ink }}>The code could not be drawn. Copy the link instead.</p>
        : src ? <div style={{ textAlign: "center" }}>
            <img src={src} alt={`Scan to open ${it.title}`} style={{ width: 260, height: 260 }} />
            <p style={{ fontSize: 13, color: T.ink3, margin: "6px 0 14px" }}>Scanning it opens the sign-up page.</p>
            <button type="button" style={quietBtn} onClick={() => saveFile(pngOf(src), "volunteer-sign-up-qr.png")}>Download</button>
          </div> : <p style={{ fontSize: 14, color: T.ink3 }}>Drawing it…</p>}
    </Modal>
  );
}

export function EmailPreview({ it, onClose }) {
  const [r] = useRead(emailPicturePath(it), ["draft", "fund", "org"]);
  const p = r.loading ? null : r.data || { failed: true };
  return (
    <Modal onClose={onClose} title={it.title} width={720}>
      <div data-testid="email-preview">
        {!p ? <p style={{ fontSize: 14, color: T.ink3 }}>Loading…</p> : p.failed ? <p style={{ fontSize: 14, color: T.ink }}>The preview didn't load. Close this and try once more.</p> : <>
          {p.subject && <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, marginBottom: 4 }}>{p.subject}</div>}
          {p.note && <div style={{ fontSize: 12.5, color: T.ink3, marginBottom: 8 }}>{p.note}</div>}
          <iframe title={`${it.title}, as it arrives`} srcDoc={p.html} sandbox="" style={{ width: "100%", height: "62vh", border: "1px solid " + T.hair, borderRadius: 10, background: T.onFill }} />
        </>}
      </div>
    </Modal>
  );
}

// Each automatic email is edited where it is written.
const AUTO_EDIT = { gift_receipt: "receipts", year_end: "receipts" };
export function openEmail(it, onNavigate) {
  if (it.source === "template") return onNavigate("communications", { subtab: "templates", templateId: it.templateId, back: BACK });
  if (it.source === "starter") return onNavigate("communications", { subtab: "templates", startKey: it.starterKey, back: BACK });
  if (it.source === "campaign") { askCampaign(it.campaignId); return onNavigate("communications", { subtab: "campaigns", campaignId: it.campaignId }); }
  return onNavigate("settings", { section: AUTO_EDIT[it.typeKey] || "automatic" });
}

const open = (it, onNavigate) => (it.medium === "page" ? openTarget(it.edit, onNavigate) : it.medium === "letter" ? onNavigate("communications", { subtab: "letters" }) : openEmail(it, onNavigate));

export function ItemPicture({ it, brand, ratio, style }) {
  const label = `${it.title}, as ${it.medium === "page" ? "donors see it" : "it arrives"}`;
  return it.medium === "page" ? <PagePicture picture={it.picture} brand={brand} ratio={ratio} label={label} style={style} />
    : <EmailPicture path={emailPicturePath(it)} ratio={ratio} label={label} style={style} />;
}

function MadeCard({ it, brand, isReadOnly, isAdmin, onNavigate, onPreview, onQr, onWebsite }) {
  const canEdit = !isReadOnly && (it.medium !== "page" || mayEditPage(it.edit, isAdmin));
  return (
    <div data-testid="made-card" data-made={it.key} data-medium={it.medium} data-status={it.status} style={{ ...softCard, overflow: "hidden", display: "flex", flexDirection: "column", minWidth: 0 }}>
      <OpenThumb medium={it.medium} onOpen={canEdit ? () => open(it, onNavigate) : null}><div style={{ position: "relative", background: T.bgDeep }}>
        <MediumTag medium={it.medium} />
        {it.medium === "letter" ? <div style={{ aspectRatio: "4 / 3", display: "grid", placeItems: "center", padding: 24 }}>
            <div style={{ ...softCard, borderRadius: 4, width: "62%", aspectRatio: "8.5 / 8", padding: 14, display: "grid", gap: 7, alignContent: "start" }}><b style={{ fontSize: 12, color: T.ink }}>{brand.name}</b>{[100, 92, 97, 60].map(w => <span key={w} style={{ height: 5, width: w + "%", background: T.bg2, borderRadius: 3 }} />)}</div></div>
          : <ItemPicture it={it} brand={brand} ratio="4 / 3" style={{ borderRadius: 0, border: "none" }} />}
      </div></OpenThumb>
      <div style={{ padding: "12px 14px 14px", display: "flex", flexDirection: "column", gap: 6, flex: 1 }}>
        <div className="made-head" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span title={it.title} style={{ flex: 1, minWidth: 0, fontSize: 14.5, fontWeight: 700, color: T.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.title}</span>
          <StatePill state={it.status}>{it.words}</StatePill>
        </div>
        <div className="made-line" data-testid="made-line" style={{ fontSize: 13, color: T.ink3, lineHeight: 1.45, flex: 1 }}><Line it={it} /></div>
        <div className="made-acts" style={{ display: "flex", gap: "4px 14px", flexWrap: "wrap" }}>
          {canEdit && <button type="button" data-act="edit" style={textBtn} onClick={() => open(it, onNavigate)}>{it.source === "campaign" && it.status === "sent" ? "Open" : "Edit"}</button>}
          {it.medium === "page" && it.preview && <a data-act="view" href={it.preview} target="_blank" rel="noreferrer" style={textBtn}>View as a donor</a>}
          {it.medium === "email" && <button type="button" data-act="preview" style={textBtn} onClick={() => onPreview(it)}>Preview</button>}
          {it.medium === "page" && it.status === "live" && it.link && <CopyLink link={it.link} />}
          {it.medium === "page" && ON_A_WEBSITE.includes(it.kind) && <button type="button" data-act="website" data-viewer-ok style={textBtn} onClick={() => onWebsite(it)}>Add to your website</button>}
          {it.kind === "volunteers" && it.link && <button type="button" data-act="qr" style={textBtn} onClick={() => onQr(it)}>QR</button>}
        </div>
      </div>
    </div>
  );
}

// Nothing made: the three things to make first, each a real picture in her colours.
function FirstThree({ brand, isReadOnly, onNavigate }) {
  const [t] = useRead("/public-pages/templates", ["org"]);
  const gp = (t.data && t.data.sample && t.data.sample.givingPage) || {}, lk = gp.look || {};
  const photo = i => [lk.hero, ...(lk.photos || [])].filter(Boolean)[i] || lk.hero || null;
  const steps = [
    { key: "page", title: "Your giving page", line: "Evening look, with a photo picked for your kind of work. Add your own any time.", pic: <PagePicture picture={{ look: "evening", headline: gp.title || `Give to ${brand.name}`, lede: gp.story || "", cta: "Give now", photo: photo(0) }} brand={brand} ratio="5 / 3" label="Your giving page" style={{ borderRadius: 0, border: "none" }} />, go: { subtab: "templates", kind: "giving" } },
    { key: "email", title: "The thank-you email", line: "Goes after each gift once you write it and turn it on.", pic: <EmailPicture starterKey="person_thanks_first" ratio="5 / 3" label="The thank-you email" style={{ borderRadius: 0, border: "none" }} />, go: { subtab: "templates", startKey: "person_thanks_first", back: BACK } },
    { key: "thanks", title: "The thank-you page", line: "What a donor sees right after they give. It comes with your giving page.", pic: <PagePicture picture={{ look: "evening", headline: "Thank you!", lede: "", cta: "", photo: photo(1) }} brand={brand} ratio="5 / 3" label="The thank-you page" style={{ borderRadius: 0, border: "none" }} />, go: { subtab: "templates", kind: "thanks" } },
  ];
  return (
    <section data-testid="made-empty">
      <h2 style={h2}>Three things to make first</h2>
      <p style={{ fontSize: 13.5, color: T.ink3, margin: "4px 0 12px" }}>Each one starts finished, in your colors, with a real photo. Change any word or picture before it goes live.</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(260px, 100%), 1fr))", gap: 18 }}>
        {steps.map((s, i) => (
          <div key={s.key} data-step={s.key} style={{ ...softCard, overflow: "hidden" }}>
            <div style={{ position: "relative" }}><MediumTag medium="step">Step {i + 1}</MediumTag>{s.pic}</div>
            <div style={{ padding: 16 }}>
              <div style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>{s.title}</div>
              <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.5, margin: "4px 0 12px" }}>{s.line}</div>
              {!isReadOnly && <button type="button" style={primaryBtn} onClick={() => onNavigate("communications", s.go)}>Start it</button>}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// What a donor sees after a gift, in order.
function InOrder({ items, brand, onClose }) {
  const when = ["Right after the gift", "Next, by email", "In January"];
  return (
    <Modal onClose={onClose} title="What a donor sees, in order" width={860}>
      <div data-testid="thanks-in-order" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 14 }}>
        {items.map((it, i) => (
          <div key={it.key}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: T.ink3, marginBottom: 6 }}>{i + 1}. {when[i]}</div>
            <ItemPicture it={it} brand={brand} ratio="4 / 5" />
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}><b style={{ fontSize: 14, color: T.ink }}>{it.title}</b><StatePill state={it.status}>{it.words}</StatePill></div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

export default function Everything({ brand, orgName, isReadOnly, isAdmin, onNavigate, startKind }) {
  const [pages, reloadPages] = useRead("/public-pages", ["org", "gift", "event", "person", "volunteer"]);
  const [made, reloadMade] = useRead("/communications/made", ["fund", "totals", "draft", "org"]);
  const [kind, setKindState] = useState(startKind || "");
  const [state, setState] = useState("");
  const [q, setQ] = useState("");
  const [preview, setPreview] = useState(null);
  const [qr, setQr] = useState(null), [site, setSite] = useState(null);
  const [inOrder, setInOrder] = useState(false);
  const b = useMemo(() => ({ ...brand, name: orgName }), [brand, orgName]);
  const rows = useMemo(() => ((pages.data && pages.data.tabs) || []).flatMap(t => t.rows).map(pageItem), [pages.data]);
  const items = useMemo(() => {
    const thanks = pages.data && pages.data.thanksPage ? [pageItem(pages.data.thanksPage)] : [];
    const d = made.data || {};
    const at = it => STATE_ORDER[it.status] * 100 + KIND_ORDER.indexOf(it.kinds[0]) * 10;
    return [...rows, ...thanks, ...(d.emails || []).map(emailItem), ...(d.letters || []).map(emailItem)].sort((x, y) => at(x) - at(y));
  }, [rows, pages.data, made.data]);
  if (pages.loading || made.loading) return <SkeletonPage tiles={4} rows={0} label="Loading everything you've made" />;
  if (pages.err || made.err) return <Failed err={pages.err || made.err} retry={() => { reloadPages(); reloadMade(); }} />;

  const go = opts => onNavigate("communications", opts);
  const started = rows.length || items.some(i => i.source === "campaign" || i.source === "template" || (i.source === "auto" && i.status !== "draft") || i.medium === "letter");
  if (!started && kind !== "letters") return <>
    <InkBanner action={isReadOnly || !isAdmin ? null : "Start your giving page"} onAction={() => go({ subtab: "templates", kind: "giving" })}>You haven't made anything yet. Start with your giving page: it's what your thank-you email and year-end statement point back to.</InkBanner>
    <FirstThree brand={b} isReadOnly={isReadOnly} onNavigate={onNavigate} />
  </>;

  const setKind = k => {
    setKindState(k);
    const qs = new URLSearchParams(window.location.search);
    if (k) qs.set("kind", k); else qs.delete("kind");
    if (qs.get("subtab") === "letters") qs.set("subtab", "made");
    window.history.replaceState(window.history.state, "", window.location.pathname + (qs.toString() ? "?" + qs : ""));
  };
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = items.filter(it => (!kind || it.kinds.includes(kind)) && (!state || it.status === state) && words.every(w => String(it.title).toLowerCase().includes(w)));
  if (kind === "thanks") shown.sort((x, y) => THANKS_ORDER(x) - THANKS_ORDER(y));
  const chips = KINDS.filter(k => !k.whenAny || k.key === kind || items.some(i => i.kinds.includes(k.key)));

  // ── The sentence, from these rows ──
  const thanksPage = items.find(i => i.kind === "thanks");
  const giving = rows.find(r => r.kind === "giving" && r.status === "live") || rows.find(r => r.kind === "giving");
  const next = made.data.next;
  let banner = null;
  if (kind === "thanks" && thanksPage) {
    const email = items.find(i => i.kinds.includes("thanks") && i.source === "template" && i.status === "live") || items.find(i => i.source === "starter") || items.find(i => i.kinds.includes("thanks") && i.source === "template");
    const steps = [thanksPage, email, items.find(i => i.typeKey === "year_end")].filter(Boolean);
    banner = <>
      <InkBanner action="See them in order" onAction={() => setInOrder(true)}>A donor who gives on {plain(thanksPage.page)} sees these in order: the thank-you page, the thank-you email, then the year-end statement in January.</InkBanner>
      {inOrder && <InOrder items={steps} brand={b} onClose={() => setInOrder(false)} />}
    </>;
  } else if (next) {
    const to = next.givePath ? rows.find(r => r.preview && next.givePath.replace(/\/$/, "").endsWith(r.preview.replace(/\/$/, ""))) : null;
    const it = items.find(i => i.campaignId === next.id);
    banner = <InkBanner action={it ? "Preview the email" : null} onAction={() => setPreview(it)}>
      {plain(next.name)} goes to {next.people ? <><Num f={next.people} label={`Who ${next.name} goes to`} k="made.next" /> {next.people.value === 1 ? "person" : "people"}</> : "its list"} {orgWhen(next.when)}.
      {to ? ` Its Give button points to ${plain(to.title)}, which is ${to.statusWords === "Live" ? "Live" : to.statusWords.charAt(0).toLowerCase() + to.statusWords.slice(1)}.` : ""}
    </InkBanner>;
  } else if (!giving) {
    banner = <InkBanner action={isReadOnly || !isAdmin ? null : "Start your giving page"} onAction={() => go({ subtab: "templates", kind: "giving" })}>You have no giving page yet. It's what your thank-you email and year-end statement point back to.</InkBanner>;
  } else if (giving.status === "waiting") {
    banner = <InkBanner action="Connect payments" onAction={() => onNavigate("settings", { section: "connections" })}>Nobody can give on {plain(giving.title)} yet, because payments aren't connected. Connect them and it opens.</InkBanner>;
  } else if (giving.status === "draft") {
    banner = <InkBanner action={isReadOnly || !mayEditPage(giving.edit, isAdmin) ? null : "Open it"} onAction={() => open(giving, onNavigate)}>{plain(giving.title)} is still a draft. Publish it and people can give.</InkBanner>;
  } else {
    banner = <InkBanner action={isReadOnly ? null : "Choose who to write to"} onAction={() => go({ subtab: "audience" })}>{plain(giving.title)} is Live, and no email is scheduled to point people to it.</InkBanner>;
  }

  return (
    <div data-testid="made">
      <style>{`.made-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(255px,1fr));gap:18px;}
        .made-chips{display:flex;gap:7px;flex-wrap:wrap;flex:1 1 auto;min-width:0;}
        @media (max-width:768px){.made-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}.made-line,.made-acts{display:none!important;}.made-head{flex-direction:column;align-items:flex-start!important;}.made-head>span:first-child{max-width:100%;}
          .made-bar{flex-wrap:nowrap!important;overflow-x:auto;margin:0 -16px 14px!important;padding:0 16px;scrollbar-width:none;}.made-bar>*{flex:0 0 auto!important;}.made-chips{flex-wrap:nowrap;}}`}</style>
      {banner}
      <div className="made-bar" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
        <div className="made-chips" role="group" aria-label="Kinds" data-testid="made-kinds">
          <Pill on={!kind} data-kind="all" onClick={() => setKind("")}>All</Pill>
          {chips.map(k => <Pill key={k.key} on={kind === k.key} data-kind={k.key} onClick={() => setKind(k.key)}>{k.label}</Pill>)}
        </div>
        <div style={{ display: "flex", gap: 8, marginLeft: "auto" }}>
        <select aria-label="State" data-testid="made-state" value={state} onChange={e => setState(e.target.value)} style={pillSelect}>{STATES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <input type="search" aria-label="Search everything you've made" data-testid="made-search" placeholder="Search" value={q} onChange={e => setQ(e.target.value)} style={{ ...inp, width: 112, borderRadius: 99, padding: "6px 14px", minHeight: 34 }} />
        </div>
      </div>
      {shown.length > 0 && <div className="made-grid">{shown.map(it => <MadeCard key={it.key} it={it} brand={b} isReadOnly={isReadOnly} isAdmin={isAdmin} onNavigate={onNavigate} onPreview={setPreview} onQr={setQr} onWebsite={setSite} />)}</div>}
      {!shown.length && kind !== "letters" && (
        <div data-testid="made-none" style={{ ...softCard, padding: 28, fontSize: 14, color: T.ink3 }}>
          {q || state ? "Nothing here matches. " : `No ${(KINDS.find(k => k.key === kind) || { label: "pages or emails" }).label.toLowerCase()} yet. `}
          {q || state ? <button type="button" style={textBtn} onClick={() => { setQ(""); setState(""); setKind(""); }}>Show them all</button>
            : !isReadOnly && <button type="button" style={textBtn} onClick={() => go({ subtab: "templates", kind })}>Start one from a template &rarr;</button>}
        </div>
      )}
      {kind === "letters" && <div style={{ marginTop: 18 }}><PrintedLetters isReadOnly={isReadOnly} onNavigate={onNavigate} /></div>}
      {preview && <EmailPreview it={preview} onClose={() => setPreview(null)} />}
      {site && <WebsiteBox id={site.id} onClose={() => setSite(null)} />}
      {qr && <QrModal it={qr} onClose={() => setQr(null)} />}
    </div>
  );
}
