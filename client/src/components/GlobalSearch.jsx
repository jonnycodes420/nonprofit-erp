// components/GlobalSearch.jsx · PHOTO-1. THE ONE SEARCH (FIX-26), out of TopBar.jsx so Home's first look on a phone,
// where the desktop bar is hidden and the header shows only a search icon, does not download it. TopBar draws the same
// box (SearchBox) and loads this file when it is first used: a click, the focus, a key or ⌘K; what was typed carries over.
import { useState, useEffect, useLayoutEffect, useRef, useMemo } from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigationType } from "react-router-dom";
import { apiFetch } from "../api";
import { T, DriftBadge, PersonMark } from "./shared";
import { PERSON_TYPES, typeLabels } from "../../../shared/personType.js";
import { RecordLink } from "./RecordLink";
import { tabHref, isPlainLeftClick } from "../lib/appUrls";
import { isApplePlatform, searchShortcutLabel, OPEN_EVENT } from "./TopBar";
import { quietly } from "../lib/chunkReload.js";

// WIRE-1 search scope: every kind of record, by GET /search?q= (routes/
// search.js), plus static quick-nav actions. All matching happens
// server-side, org-scoped; nothing is fuzzy-matched over client caches.
// RULES-1: a search row's roles are the ones the server SHOWS (isDonor.js typesOnRead: Donor only for someone
// who has given). An empty list means a contact; typeLabels would read it back as ["donor"], so it is read as sent.
const shownLabels = r => Array.isArray(r.person_types) ? PERSON_TYPES.filter(x => r.person_types.includes(x.key)).map(x => x.label) : typeLabels(r);
// FIX-101: these seven show in an empty box. Once something is typed, every page and setting she has joins them
// (lib/searchPlaces.js). `page` is the page a row needs, `place` where it lands, so one place shows once.
const QUICK_NAV = [
  { id:"nav_reports", page:"reports", place:"page:reports", label:"Reports", hint:"Open the Reports tab",
    keywords:"reports report giving summary lybunt sybunt retention top donors",
    go:nav=>nav("reports") },
  // FLOWS-4 (W-1107-Finance-35): the Trash, by any word a person uses for it.
  { id:"nav_settings_trash", page:"settings", place:"set:trash:", name:"Trash", adminOnly:true, label:"Settings → Trash", hint:"People you deleted: restore them, or empty the trash",
    keywords:"trash bin deleted delete removed restore recover undelete bring back empty trash",
    go:nav=>nav("settings",{section:"trash"}) },
  { id:"nav_settings_receipts", page:"settings", place:"set:receipts:", name:"Tax receipts", label:"Settings → Tax Receipts", hint:"Receipt settings & year-end statements",
    keywords:"settings tax receipts receipt year end statement ein legal",
    go:nav=>nav("settings",{section:"receipts"}) },
  // FIX-25: a careful tester searched for these three and decided Steward did
  // not have them. Each is a part of Fundraising with a rail entry of its own.
  { id:"nav_auctions", page:"auctions", place:"page:auctions", label:"Auctions", hint:"Items, bids, winners and pay links",
    keywords:"auctions auction silent auction live auction bids bidding bidder paddle gala items lots winners",
    go:nav=>nav("auctions") },
  { id:"nav_p2p", page:"p2p", place:"page:p2p", label:"Peer-to-peer", hint:"Teams, fundraisers and their pages",
    keywords:"peer-to-peer peer to peer p2p teams team captain fundraisers personal fundraising page walk run ride a-thon",
    go:nav=>nav("p2p") },
  { id:"nav_memberships", page:"memberships", place:"page:memberships", label:"Memberships", hint:"Members, levels, renewals and the membership page",
    keywords:"memberships membership members member levels tiers renewals renew lapsed dues join card",
    go:nav=>nav("memberships") },
  // GIFTS-2: "recurring" and "monthly" found people's plans and never the page
  // that lists them all (Muse, 6 Nov). It opens Fundraising → Money in.
  { id:"nav_recurring", page:"fundraising", place:"fr:recurring", label:"Recurring giving", hint:"Every monthly and yearly plan, failed cards and recoveries",
    keywords:"recurring giving monthly donors monthly giving monthly gifts sustainers sustaining subscriptions plans yearly annual plan failed card dunning",
    go:nav=>nav("fundraising",{frSection:"recurring"}) },
];

// FIX-101: what a volunteer coordinator may open (shared/roleCan.js: volunteers and hours only), and the one setting
// that is theirs. The server refuses the rest (server/auth/auth.js); this only decides what is offered.
const COORDINATOR = "volunteer_coordinator", COORDINATOR_PAGES = ["dashboard", "volunteers", "settings"];
let placesFile = null;
const loadPlaces = () => (placesFile = placesFile || quietly(() => import("../lib/searchPlaces")).catch(e => { placesFile = null; throw e; }));

const fmtMoney = n => "$" + Math.round(Number(n)||0).toLocaleString();

// WIRE-1 · WHAT EACH KIND OF RESULT SAYS AND WHERE IT OPENS. The group name,
// the second line, and the screen (a tab and its options, the same ones the
// rest of the app navigates with). Order here is the order on screen.
// SEARCH-2: `key` is the server's name for the kind ("see all" asks for it).
const fmtCents = n => { const v=Number(n)||0; return "$"+(Number.isInteger(v)?v.toLocaleString():v.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})); };
const shortDay = iso => { if(!iso) return null; const d=new Date(iso+"T12:00:00"); return isNaN(d)?iso:d.toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"}); };
const SEARCH_KINDS = [
  // SEARCH-2: "Rafael gift" is the person, opened on their gifts.
  { kind:"personGifts", key:"personGifts", group:"Their gifts", row:d=>({ title:d.title+"’s gifts",
      sub:[d.inFile, d.close?"Matched "+d.why:null, d.totalGiving?fmtMoney(d.totalGiving)+" lifetime":"Gifts and pledges"].filter(Boolean).join(" · "),
      personId:d.id, personName:d.title, personKind:d.personKind||null,
      tab:"donors", opts:{selectDonorId:d.id, anchor:"gifts"} }) },
  { kind:"person", group:"People", row:d=>({
      // WALKB-1: a match that is not the name says what matched ("household: The Marlowe Hart household").
      sub:[d.inFile, d.why&&d.why!=="name"?"Matched "+d.why:null, d.organization?"Organization":(shownLabels(d).join(" · ")||"Contact"), d.contactName&&!/^contact person/.test(d.why||"")?"Contact "+d.contactName:null,
           (/^(email|phone)/.test(d.why||"")?null:d.email||d.phone)||(shownLabels(d).includes("Donor")?fmtMoney(d.totalGiving)+" lifetime":null)].filter(Boolean).join(" · "),
      personId:d.id, personName:d.title, personKind:d.personKind||null,
      tab:"donors", opts:{selectDonorId:d.id} }) },
  { kind:"household", group:"Households", row:h=>({
      sub:`${h.members} ${h.members===1?"person":"people"}`,
      tab:"donors", opts:h.openDonorId?{selectDonorId:h.openDonorId}:{}, link:!!h.openDonorId }) },
  { kind:"campaign", group:"Campaigns and appeals", row:c=>({
      sub:[c.type?c.type.charAt(0).toUpperCase()+c.type.slice(1):null, c.status].filter(Boolean).join(" · "),
      ...(c.fundraising ? { tab:"fundraising", opts:{frSection:"campaigns",campaignId:c.id} } : { tab:"communications", opts:{campaignId:c.id} }) }) },
  { kind:"event", group:"Events", row:e=>({ sub:[e.date,e.location].filter(Boolean).join(" · "), tab:"events", opts:{eventId:e.id} }) },
  // VOL-PAGE-1: a volunteer page is a page too, and opens in its editor.
  { kind:"page", group:"Giving pages", row:g=>(g.page_kind==="volunteer"
    ? { sub:"Volunteer page"+(g.slug?" · /"+g.slug:""), tab:"fundraising", opts:{frSection:"pages"}, url:"/portal-editor?page="+encodeURIComponent(g.id) }
    : { sub:g.slug?"/"+g.slug:"", tab:"fundraising", opts:{frSection:"pages"} }) },
  { kind:"p2p", group:"Peer-to-peer pages", row:f=>({ sub:f.pageTitle, tab:"fundraising", opts:{frSection:"p2p"} }) },
  { kind:"grant", group:"Grants", row:g=>({ sub:[g.program,g.amount?fmtMoney(g.amount):null].filter(Boolean).join(" · "), tab:"grants", opts:{grantId:g.id} }) },
  { kind:"auction", group:"Auctions", row:a=>({ sub:[a.status, a.itemHits?`${a.itemHits} matching ${a.itemHits===1?"item":"items"}`:null].filter(Boolean).join(" · "), tab:"fundraising", opts:{frSection:"auctions"} }) },
  { kind:"level", group:"Membership levels", row:l=>({ sub:l.price?fmtMoney(l.price):"", tab:"fundraising", opts:{frSection:"members"} }) },
  { kind:"task", group:"Open tasks", row:t=>({ sub:[t.donorName,t.due?"due "+t.due:null].filter(Boolean).join(" · "),
      ...(t.donorId ? { tab:"donors", opts:{selectDonorId:t.donorId} } : { tab:"tasks", opts:{} }) }) },
  { kind:"report", group:"Saved reports", row:r=>({ sub:"Saved report", tab:"reports", opts:{savedReport:r.id} }) },
  { kind:"dashboard", group:"Saved reports", row:r=>({ sub:"Dashboard", tab:"reports", opts:{report:"sdash:"+r.id} }) },
  { kind:"boardFile", group:"Past reports", row:b=>({ sub:[b.kindLabel||"Past board report",b.system?"from "+b.system:null,b.period].filter(Boolean).join(" · "), tab:"reports", opts:{report:"board-files"} }) },
  { kind:"document", group:"Documents", row:f=>({ sub:f.donorName, tab:"donors", opts:{selectDonorId:f.donorId} }) },
  { kind:"grantDocument", group:"Documents", row:f=>({ sub:f.funder, tab:"grants", opts:{grantId:f.grantId} }) },
  // SEARCH-2: the records that hang off a person open on that person's
  // profile, on their own row (the profile reads the #anchor).
  // FIX-83: a statement, or a receipt whose person is in the Trash, by its whole number.
  { kind:"receipt", key:"receipts", group:"Receipts and statements", row:x=>({ sub:x.sub,
      ...(x.inTrash ? { tab:"settings", opts:{section:"trash"} } : { tab:"donors", opts:{selectDonorId:x.donorId, anchor:"gifts"} }) }) },
  { kind:"gift", key:"gifts", group:"Gifts", row:g=>({ title:fmtCents(g.amount)+" from "+g.title,
      sub:[shortDay(g.date), g.receipt,g.checkNumber?"check "+g.checkNumber:g.method].filter(Boolean).join(" · "),
      tab:"donors", opts:{selectDonorId:g.donorId, anchor:"gift-"+g.id} }) },
  { kind:"plan", key:"plans", group:"Monthly plans", row:r=>({ title:fmtCents(r.amount)+(r.interval==="year"?" a year":" a month")+" from "+r.title,
      sub:{active:"Active",past_due:"Payment failed",recovering:"Recovering",recovered:"Card fixed",paused:"Paused",canceled:"Canceled"}[r.status]||r.status||"",
      tab:"donors", opts:{selectDonorId:r.donorId, anchor:"plan-"+r.id} }) },
  { kind:"pledge", key:"pledges", group:"Pledges", row:p=>({ title:fmtCents(p.amount)+" pledged by "+p.title,
      sub:[p.status==="open"?"Open":p.status==="fulfilled"?"Fulfilled":p.status==="written_off"?"Written off":p.status, p.due?"due "+shortDay(p.due):null].filter(Boolean).join(" · "),
      tab:"donors", opts:{selectDonorId:p.donorId, anchor:"pledge-"+p.id} }) },
  { kind:"journey", key:"journeys", group:"Journeys", row:j=>({ sub:[`${j.steps} ${j.steps===1?"step":"steps"}`, j.on?"On":null].filter(Boolean).join(" · "),
      tab:"journeys", opts:{journeyId:j.id} }) },
  { kind:"meeting", key:"meetings", group:"Meetings", row:m=>({ sub:[m.donorName, shortDay(m.date), m.location].filter(Boolean).join(" · "),
      ...(m.logged ? { tab:"donors", opts:{selectDonorId:m.donorId, anchor:"item-"+m.id} } : { tab:"calendar", opts:{day:m.date} }) }) },
  { kind:"email", key:"emails", group:"Emails", row:e=>({ sub:[e.from?"from "+e.from:null, e.from!==e.donorName?e.donorName:null, shortDay(e.date)].filter(Boolean).join(" · "),
      tab:"donors", opts:{selectDonorId:e.donorId, anchor:"item-"+e.id} }) },
  { kind:"note", key:"notes", group:"Notes", row:n=>({ sub:[n.donorName, shortDay(n.date)].filter(Boolean).join(" · "),
      tab:"donors", opts:{selectDonorId:n.donorId, anchor:"item-"+n.id} }) },
  { kind:"import", key:"imports", group:"Imports", row:i=>({ sub:[shortDay(i.date), `${i.rows} ${i.rows===1?"row":"rows"}`, i.undone?"Undone":null].filter(Boolean).join(" · "),
      tab:"settings", opts:{section:"imports", importId:i.id} }) },
];
// The server's names for each kind, so "See all" on a group asks for its kinds.
const SERVER_KEY = { person:"people", household:"households", campaign:"campaigns", event:"events", page:"pages",
  p2p:"p2p", grant:"grants", auction:"auctions", level:"levels", task:"tasks", report:"reports", dashboard:"dashboards",
  boardFile:"boardFiles", document:"files", grantDocument:"grantFiles" };
const serverKey = k => k.key || SERVER_KEY[k.kind];
const GROUP_TOP = 3;
// FLOWS-4 (W-1109-Volunteers-27): people who share a name carry a type chip
// (Donor, Contact, Volunteer) so the right one is picked.
const nameKey = t => String(t||"").trim().toLowerCase().replace(/\s+/g," ");
function sameNameTwins(results) {
  const n = new Map();
  (results||[]).filter(r=>r.kind==="person").forEach(r=>n.set(nameKey(r.title),(n.get(nameKey(r.title))||0)+1));
  return new Set([...n].filter(([,c])=>c>1).map(([k])=>k));
}
const typeChip = r => { if (r.organization) return "Organization"; const t = shownLabels(r); return t.includes("Donor") ? "Donor" : t.includes("Volunteer") ? "Volunteer" : "Contact"; };


// FIX-26: THE ONE SEARCH, for the desktop bar and the phone header alike. It
// was written inside TopBar, which a phone never shows, so on a phone nothing
// could be searched for and Auctions, Peer-to-peer and Memberships could not
// be found. Same server search, same quick-nav list, same rows.
export default function GlobalSearch({ onNavigate, inputRef, style, autoFocus = false, startOpen = autoFocus, onPicked, placeholder = `Search people, gifts, notes, meetings… ${searchShortcutLabel()}`, initialQ = "", pages = "", role = null, portalTier = false }) {
  // PHOTO-1: TopBar's SearchBox held the box until this file was in; what was typed there, and its focus, carry over.
  const [q,setQ] = useState(initialQ);
  const [results,setResults] = useState(null);   // [{kind,id,title,…}] | null
  const [more,setMore] = useState({});           // server kind -> it has more than it sent
  const [hint,setHint] = useState();     // FIX-83: the server's word when what was typed is part of a receipt number
  const [inTrash,setInTrash] = useState(0);      // HONEST-16: people in the Trash who match
  const [expanded,setExpanded] = useState(null);  // { group, results } once "See all" is picked
  const [open,setOpen] = useState(startOpen);
  const [sel,setSel] = useState(0);
  const rootRef = useRef(null);
  const seqRef = useRef(0);
  const shownSeqRef = useRef(0);                 // LIST-3: the question the answer on screen answers
  const [failed,setFailed] = useState(null);     // FIX-71: the words whose search did not finish
  const [again,setAgain] = useState(0);          // FIX-71: "Try again"
  const [pending,setPending] = useState(false);  // LIST-3: the latest question is still on its way
  const qRef = useRef(""); qRef.current = q;
  const movedRef = useRef(false);
  // LIST-2: the words the results on screen answer, and an Enter pressed
  // before they arrived (it opens the top match when they do).
  const [resultsFor,setResultsFor] = useState(null);
  const enterRef = useRef(null);
  // FIX-101: the list of pages and settings: null until asked for, then its search, or false when it did not load.
  const [places,setPlaces] = useState(null);

  // PHOTO-1: the caret goes after what was typed in the stand-in box, so the next key adds to it.
  // FIX-88: in the same step that draws the box. A moment later, a letter typed in between was left behind the caret.
  useLayoutEffect(()=>{
    const el = inputRef.current;
    if (el && initialQ && el === document.activeElement) el.setSelectionRange(initialQ.length, initialQ.length);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);

  useEffect(()=>{
    const onDown = e => { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown",onDown);
    return ()=>document.removeEventListener("mousedown",onDown);
  },[]);

  // WIRE-1: ONE server search (GET /search), org-scoped, every kind of
  // record by its name, five of each. Debounced; a stale answer is dropped.
  // FIX-46: and again each time the box opens, so a person's figures are
  // today's, not the ones from before a gift was logged elsewhere.
  // LIST-3: an answer is dropped only when a NEWER one is already on screen.
  // It used to be dropped whenever a newer question had been asked, so on a
  // slow connection (prod, ~0.9 s) every answer was thrown away while she was
  // still typing and Cmd+K showed nothing until she stopped. Now the latest
  // answer to land stays up until a newer one replaces it, and "Searching…"
  // shows while the first is on its way.
  useEffect(()=>{
    const term = q.trim();
    if (term.length < 2) { setFailed(null); setResults(null); setResultsFor(null); setPending(false); shownSeqRef.current = ++seqRef.current; return; }
    if (!open) return;
    const seq = ++seqRef.current;
    setPending(true); setFailed(null);
    const t = setTimeout(async ()=>{
      const land = (list, moreOf, trash = 0, say) => {
        if (seq < shownSeqRef.current) return; // a newer answer is already on screen
        // An older answer shows only while it is for the start of what she has typed now.
        if (seq !== seqRef.current && !qRef.current.trim().toLowerCase().startsWith(term.toLowerCase())) return;
        shownSeqRef.current = seq;
        setResults(list); setMore(moreOf); setInTrash(trash); setHint(say); setExpanded(null);
        // FIX-101: Enter never opens a close spelling, so the first one is not marked as the row Enter opens.
        if (!movedRef.current) setSel(list.some(r=>r.close) ? -1 : 0);
        setResultsFor(term);
        if (seq === seqRef.current) setPending(false);
      };
      try {
        const r = await apiFetch(`/search?q=${encodeURIComponent(term)}&close=1`);
        land(Array.isArray(r?.results) ? r.results : [], r?.more || {}, r?.inTrash || 0, r?.hint);
      } catch {
        // FIX-71 item 1: a search that ran out of time said "No matches" for a donor who was there. It is not an answer.
        if (seq !== seqRef.current) return;
        shownSeqRef.current = seq;
        setResults(null); setMore({}); setInTrash(0); setExpanded(null); setResultsFor(null); setPending(false); setFailed(term);
      }
    }, enterRef.current === term ? 0 : 220);
    return ()=>clearTimeout(t);
  },[q,open,again]);

  // FIX-101: asked for when she first types, never with the page. If it does not load, people still show, and so do the seven.
  const typing = q.trim().length > 0;
  useEffect(()=>{
    if (!typing || places) return undefined;
    let live = true;
    loadPlaces().then(m=>{ if (live) setPlaces(()=>m.searchPlaces); }).catch(()=>{ if (live) setPlaces(false); });
    return ()=>{ live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[typing]);

  const navMatches = useMemo(()=>{
    const term = q.trim().toLowerCase();
    const isAdmin = role==="admin", coordinator = role===COORDINATOR;
    const has = pages.split(" ").filter(id=>!coordinator||COORDINATOR_PAGES.includes(id));
    const quick = QUICK_NAV.filter(a=>has.includes(a.page)&&(!a.adminOnly||isAdmin)&&!(coordinator&&a.page==="settings"));
    // POLISH-1: an empty box that has been opened (a click, ⌘K or Ctrl K)
    // shows where it can take her, instead of nothing at all.
    if (!term) return quick;
    if (places) return places(q, { quick, pages: has, who: { isAdmin, viewer: role==="viewer", portalTier, only: coordinator?"preferences":null } });
    return quick.filter(a=>a.keywords.includes(term)||a.label.toLowerCase().includes(term));
  },[q,places,pages,role,portalTier]);

  // SEARCH-2: "See all" on a group: the same search, only that group's kinds,
  // up to fifty of each. The group grows in place; the rest stay as they were.
  const seeAll = async group => {
    const keys = SEARCH_KINDS.filter(k=>k.group===group).map(serverKey);
    const term = q.trim(); const seq = seqRef.current;
    try {
      const r = await apiFetch(`/search?q=${encodeURIComponent(term)}&kinds=${keys.join(",")}&close=1`);
      if (seq !== seqRef.current) return;
      setExpanded({ group, results: Array.isArray(r?.results) ? r.results : [] });
    } catch { /* the top three stay */ }
    inputRef.current?.focus();
  };

  const pick = item => {
    if (item.seeAll) { seeAll(item.seeAll); return; }
    setOpen(false); setQ(""); setResults(null); setExpanded(null);
    inputRef.current?.blur();
    item.onSelect();
    if (onPicked) onPicked();
  };

  // Flat, ordered list backing keyboard navigation; groups are a render
  // concern only.
  const flat = useMemo(()=>{
    const out = [];
    // WIRE-1: each result is a row in its kind's group, in SEARCH_KINDS
    // order, and opens the screen that kind lives on.
    // SEARCH-2: three to a group, then "See all" when it holds more.
    const byKind = {};
    (results||[]).forEach(r=>{ (byKind[r.kind] = byKind[r.kind] || []).push(r); });
    const exp = {};
    (expanded?.results||[]).forEach(r=>{ (exp[r.kind] = exp[r.kind] || []).push(r); });
    const groupNames = [];
    SEARCH_KINDS.forEach(k=>{ if (!groupNames.includes(k.group)) groupNames.push(k.group); });
    const twins = sameNameTwins(results);   // FLOWS-4: two people with one name say which is which
    groupNames.forEach(g=>{
      const kinds = SEARCH_KINDS.filter(k=>k.group===g);
      const all = expanded?.group===g;
      const rows = [];
      kinds.forEach(k=>(((all?exp:byKind)[k.kind])||[]).forEach(r=>{
        const row = k.row(r);
        rows.push({ group:g, key:k.kind+"_"+r.id, title:r.title, wholeName:!!r.wholeName, close:!!r.close, ...row, chip:k.kind==="person"&&twins.has(nameKey(r.title))?typeChip(r):null,
          onSelect:row.url?()=>window.location.assign(row.url):()=>onNavigate(row.tab,row.opts),
          href:row.url||(row.link===false?undefined:tabHref(row.tab,row.opts)) });
      }));
      // POLISH-15 item 1: every whole-word name match shows ("Ravensmere" lists every Ravensmere), then the usual three.
      // FIX-101: and every close spelling the server offers, which is five at most.
      const top = Math.max(GROUP_TOP, rows.filter(r=>r.wholeName||r.close).length);
      const shown = all ? rows : rows.slice(0, top);
      out.push(...shown);
      const hasMore = !all && (rows.length > top || kinds.some(k=>more[serverKey(k)]));
      if (hasMore) out.push({ group:g, key:"seeall_"+g, title:"See all "+g.toLowerCase(), seeAll:g, isSeeAll:true });
    });
    const goTo = navMatches.map(a=>({
      group:"Go to", key:a.id, title:a.label, sub:a.hint, exact:!!a.exact,
      onSelect:()=>a.go(onNavigate),
    }));
    // FIX-101: a page's or a setting's exact name comes first, unless a person was found, a close spelling included.
    const person = (results||[]).some(r=>r.kind==="person"||r.kind==="personGifts");
    return goTo[0]?.exact && !person ? [...goTo, ...out] : [...out, ...goTo];
  },[results,more,expanded,navMatches,onNavigate]);

  // FIX-101: what Enter opens before she has arrowed anywhere. The page named exactly, when it leads; else the first record
  // that is not a close spelling; else the first "Go to". A close spelling is only offered, so with nothing else found
  // Enter opens nothing and the list stays. Nor does it leave a search that did not finish for a page that is only like it.
  const enterOpens = () => {
    if (flat[0]?.exact) return flat[0];
    if (failed) return null;
    return flat.find(x=>x.group!=="Go to"&&!x.seeAll&&!x.close) || (flat.some(x=>x.close) ? null : flat[0]);
  };

  // LIST-2: Enter pressed while the answer was on its way opens the top match
  // (a record, never the first "Go to" link) the moment it lands.
  useEffect(()=>{
    const term = enterRef.current;
    if (!term || places===null || (resultsFor !== term && failed !== term)) return;
    enterRef.current = null;
    const top = enterOpens();
    if (top) pick(top);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[resultsFor,failed,flat,places]);

  const empty = q.trim().length===0;
  const searching = pending && q.trim().length>=2 && results===null;
  const showDrop = open && (empty || flat.length>0 || searching || !!failed || (q.trim().length>=2 && results!==null));

  // POLISH-1 — ⌘K / Ctrl K opens the list even when the box already has the
  // focus. FIX-298: so do typing, a click and the down arrow; Tab alone does not, or every trip past the box opens it.
  useLayoutEffect(()=>{   // in the step that draws the box: a key pressed right after it is drawn is heard
    const el = inputRef.current;
    if (!el) return undefined;
    const on = () => flushSync(() => setOpen(true));   // drawn with the key press, as it was when focus opened it
    el.addEventListener(OPEN_EVENT, on);
    return ()=>el.removeEventListener(OPEN_EVENT, on);
  },[inputRef]);

  // FIX-101: while the list is open, Escape closes it wherever the focus is. It was heard by the box alone, so after a Tab
  // it did nothing. A window open over the page keeps its own Escape.
  useEffect(()=>{
    if (!open) return undefined;
    const onEscape = e => {
      if (e.key!=="Escape") return;
      const at = document.activeElement, mine = !!rootRef.current?.contains(at);
      if (!mine && at?.closest?.('[role="dialog"],[aria-modal="true"]')) return;
      setOpen(false);
      if (mine) at.blur();
    };
    document.addEventListener("keydown",onEscape);
    return ()=>document.removeEventListener("keydown",onEscape);
  },[open]);
  // And going to another page closes it. A page that only tidies its own address (a replace) has not gone anywhere.
  const { pathname, search } = useLocation(), how = useNavigationType();
  const wasAt = useRef(pathname+search);
  useEffect(()=>{
    const from = wasAt.current.split("?")[0];
    if (wasAt.current===pathname+search) return;
    wasAt.current = pathname+search;
    if (from!==pathname || how!=="REPLACE") setOpen(false);
  },[pathname,search,how]);

  const onKeyDown = e => {
    const typed = q.trim();
    if (e.key==="Enter" && typed.length>=2 && !movedRef.current && failed!==typed && (resultsFor!==typed || places===null)) {
      e.preventDefault(); enterRef.current = typed; setOpen(true);
      return;
    }
    if (e.key==="ArrowDown" && !open) { e.preventDefault(); setOpen(true); return; }
    if (!flat.length) return;
    if (e.key==="ArrowDown") { e.preventDefault(); movedRef.current = true; setSel(s=>(s+1)%flat.length); setOpen(true); }
    else if (e.key==="ArrowUp") { movedRef.current = true; e.preventDefault(); setSel(s=>(s<1?flat.length:s)-1); }
    // An empty box only goes somewhere once she has arrowed to a row.
    else if (e.key==="Enter") { e.preventDefault(); const top = movedRef.current ? flat[sel] || enterOpens() : q.trim() ? enterOpens() : null; if (top) pick(top); }
  };

  // Grouped render preserving flat indices
  let flatIdx = -1;
  const groups = [];
  flat.forEach(item=>{
    const last = groups[groups.length-1];
    if (!last || last.name!==item.group) groups.push({name:item.group,items:[item]});
    else last.items.push(item);
  });

  return (
    <div ref={rootRef} style={style} onBlur={e=>{ if (e.relatedTarget && !rootRef.current?.contains(e.relatedTarget)) setOpen(false); }}>
      <span style={{position:"absolute",left:11,top:"50%",transform:"translateY(-50%)",color:"rgba(240,237,230,0.62)",fontSize:13,pointerEvents:"none"}}>⌕</span>
      <input
        ref={inputRef}
        className="topbar-search"
        data-testid="global-search"
        value={q}
        onChange={e=>{setQ(e.target.value);setOpen(true);movedRef.current=false;}}
        onClick={()=>setOpen(true)}
        aria-label="Search"
        aria-keyshortcuts={isApplePlatform() ? "Meta+K" : "Control+K"}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
        placeholder={placeholder}
        style={{width:"100%",boxSizing:"border-box",background:T.bgElevated,border:"1px solid "+T.green650,borderRadius:10,padding:"7px 12px 7px 30px",color:T.inkInverse,fontSize:13,outline:"none",fontFamily:"inherit"}}
      />
      {showDrop && <div data-testid="search-dropdown" style={{position:"absolute",top:"calc(100% + 6px)",left:0,right:0,background:T.inkFill,border:"1px solid "+T.green650,borderRadius:12,boxShadow:"0 12px 40px rgba(0,0,0,0.45)",padding:"6px 0",maxHeight:420,overflowY:"auto",zIndex:130}}>
        {searching && !flat.length && <div data-testid="search-searching" style={{padding:"8px 14px 4px",fontSize:12.5,color:"rgba(240,237,230,0.7)"}}>Searching…</div>}
        {empty && <div data-testid="search-hint" style={{padding:"8px 14px 4px",fontSize:12.5,color:"rgba(240,237,230,0.7)"}}>Type a name, a gift, a note or a meeting.</div>}
        {!empty && !searching && failed && <div data-testid="search-failed" role="alert" style={{padding:"10px 14px",fontSize:12.5,color:"rgba(240,237,230,0.85)"}}>The search for “{failed}” did not finish, so nobody is ruled out.{" "}
          <button type="button" data-testid="search-again" onMouseDown={e=>e.preventDefault()} onClick={()=>setAgain(n=>n+1)} style={{background:"none",border:"none",padding:0,color:T.inkInverse,fontSize:12.5,fontWeight:700,textDecoration:"underline",cursor:"pointer",fontFamily:"inherit"}}>Try again</button></div>}
        {!empty && !searching && !failed && flat.length===0 && <div style={{padding:"10px 14px",fontSize:12.5,color:"rgba(240,237,230,0.62)"}}>No matches for “{q.trim()}”{hint}</div>}
        {/* HONEST-16: somebody who can't be found may be in the Trash, so that is said */}
        {!empty && !searching && inTrash>0 && <RecordLink to={tabHref("settings",{section:"trash"})} data-testid="search-in-trash" style={{display:"block",padding:"8px 14px",fontSize:12.5,color:"rgba(240,237,230,0.85)",textDecoration:"underline"}}>{inTrash===1?"1 person in the Trash matches":`${inTrash} people in the Trash match`}. Open Trash</RecordLink>}
        {groups.map(gr=><div key={gr.name}>
          <div className="eyebrow" style={{padding:"6px 14px 3px",color:"rgba(240,237,230,0.62)"}}>{gr.name}</div>
          {gr.items.map(item=>{
            flatIdx++;
            const active = flatIdx===sel && (!empty || movedRef.current);
            const i = flatIdx;
            // FIX-13 Part 6 — a person or grant result is a real link, so
            // Cmd/Ctrl/middle-click opens it in a new tab. A plain press still
            // picks it on mousedown (before the field's blur closes the list).
            const Row = item.href ? RecordLink : "button";
            return <Row key={item.key} data-testid="search-result" {...(item.href?{to:item.href,onOpen:()=>{}}:{})}
              onMouseDown={e=>{if(item.href&&!isPlainLeftClick(e))return;e.preventDefault();pick(item);}}
              onMouseEnter={()=>setSel(i)}
              style={{display:"block",width:"100%",textAlign:"left",background:active?T.bgElevated:"transparent",border:"none",borderLeft:`3px solid ${active?T.gold:"transparent"}`,padding:"7px 14px 7px 11px",cursor:"pointer",boxSizing:"border-box"}}>
              <div style={{display:"flex",alignItems:"center",gap:8,minWidth:0}}>
                {/* BUILD-94 Part 1 — the same mark the profile and every list
                    uses. Only people get one; a grant is not a person. */}
                {item.personId && <PersonMark id={item.personId} name={item.personName} kind={item.personKind} size={22}/>}
                <div style={{minWidth:0,flex:1}}>
                  <div style={{fontSize:13,fontWeight:600,color:T.inkInverse,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",display:"flex",alignItems:"center",gap:6}}>
                    <span style={{overflow:"hidden",textOverflow:"ellipsis",...(item.isSeeAll?{color:T.gold,fontWeight:700,fontSize:12}:{})}} {...(item.isSeeAll?{"data-testid":"search-see-all"}:{})}>{item.title}</span>
                    {item.chip && <span data-testid="search-type-chip" style={{flexShrink:0,fontSize:10,fontWeight:700,padding:"1px 7px",borderRadius:99,border:"1px solid rgba(240,237,230,0.35)",color:T.inkInverse}}>{item.chip}</span>}
                    <DriftBadge drift={item.drift}/>
                  </div>
                  {item.sub && <div style={{fontSize:11.5,color:"rgba(240,237,230,0.7)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{item.sub}</div>}
                </div>
              </div>
            </Row>;
          })}
        </div>)}
      </div>}
    </div>
  );
}
