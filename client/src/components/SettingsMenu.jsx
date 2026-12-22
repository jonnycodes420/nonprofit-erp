// SettingsMenu.jsx · SETTINGS-1. THE MENU ABOVE SETTINGS, at the bottom of the rail on a computer. Nothing is set
// here that is not in Settings too: the look is saved through the same saveLook, and Customize is the same editor.
// Its own chunk, loaded when it is first opened. Opens on a click, Enter or Space; the arrow keys move; Escape, a
// click outside or a choice closes it, and focus goes back to Settings. A phone has no menu (SettingsShell's list).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Settings as Gear, UserRound, Mail, ListChecks, Wallet, Users, Star, CircleHelp, ArrowLeftRight, LogOut } from "lucide-react";
import { apiFetch } from "../api";
import { T } from "./shared";
import { useSigner, waitingWords } from "../lib/signer";
import { useMyOrgs } from "../lib/myOrgs";
import { useMorningEmail } from "../lib/morningEmail";
import { hourLabel } from "../../../shared/morningEmailState.js";
import { roleWord } from "../../../shared/viewOnly.js";
import { saveLook, useLook } from "../theme/theme";
import { errorMessage } from "../lib/domainError";
import { MORNING_ROW } from "./settings/settingsTabs";

const LOOKS = [["light", "Light"], ["dark", "Dark"], ["match", "Match computer"]];
const line = { borderTop: "1px solid " + T.bg3, margin: "6px 14px" };
const tellBar = what => window.dispatchEvent(new CustomEvent("steward:topbar", { detail: what }));   // TopBar holds Help, What's new and the switcher

export default function SettingsMenu({ anchor, auth, logout, billing, customize, onNavigate, onClose }) {
  const box = useRef(null);
  const user = auth?.user || {}, isAdmin = user.role === "admin", viewer = user.role === "viewer";
  const signer = useSigner(isAdmin);   // only an admin can choose who signs, so only an admin is asked to
  const orgs = useMyOrgs(!user.support);
  const mail = useMorningEmail(), look = useLook();
  const [team, setTeam] = useState(null);
  const [fresh, setFresh] = useState(false);
  const [bad, setBad] = useState("");
  const [at, setAt] = useState(null);
  useEffect(() => {
    let live = true;
    if (!viewer) apiFetch("/org/team").then(r => live && setTeam(Array.isArray(r) ? r.length : null)).catch(() => {});
    const newest = typeof __WN_LATEST__ !== "undefined" ? __WN_LATEST__ : "";
    let seen = ""; try { seen = localStorage.getItem("npe_whats_new_seen") || ""; } catch { /* private window */ }
    if (newest && newest !== seen) apiFetch("/changelog/hidden").then(d => live && setFresh(!(d.hidden || []).includes(newest))).catch(() => {});
    return () => { live = false; };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const close = back => { if (back && anchor) anchor.focus(); onClose(); };
  // Above the Settings row, never over it or off the top of the window.
  useLayoutEffect(() => {
    const place = () => { const r = anchor ? anchor.getBoundingClientRect() : { top: window.innerHeight - 60 }; setAt({ bottom: window.innerHeight - r.top + 8, max: Math.max(200, r.top - 72) }); };
    place(); window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);
  const ready = !!at;
  useEffect(() => { if (ready) box.current?.querySelector('[data-testid="settings-menu-all"]')?.focus({ preventScroll: true }); }, [ready]);
  useEffect(() => {
    const down = e => { if (!box.current?.contains(e.target) && !anchor?.contains(e.target)) close(false); };
    const key = e => { if (e.key === "Escape") { e.preventDefault(); close(true); } };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  });
  const keys = e => {
    const all = [...box.current.querySelectorAll("[data-menu-item]")], i = all.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (e.key === "Tab") { close(true); return; }
    if (to === undefined) return;
    e.preventDefault(); all[(to + all.length) % all.length].focus();
  };
  const choose = go => { close(true); go(); };
  const open = (section, subtab) => () => onNavigate("settings", section ? { section, ...(subtab ? { subtab } : {}) } : undefined);

  const row = (testid, Icon, label, value, go) => <button key={testid} type="button" role="menuitem" data-menu-item="" data-testid={testid} className="settings-menu-row" onClick={() => choose(go)}
    style={{ display: "flex", alignItems: "center", gap: 12, width: "calc(100% - 16px)", margin: "0 8px", boxSizing: "border-box", padding: "8px 12px", minHeight: 36, border: "none", borderRadius: 9, background: "transparent", color: T.ink, fontFamily: "inherit", fontSize: 14.5, textAlign: "left", cursor: "pointer" }}>
    <Icon size={18} strokeWidth={1.75} aria-hidden="true" style={{ flexShrink: 0 }}/><span style={{ flex: 1 }}>{label}</span>{value && <span style={{ fontSize: 12.5, color: T.ink3 }}>{value}</span>}
  </button>;
  const charge = billing?.nextChargeDay;   // the day Billing itself shows
  const many = (orgs || []).length > 1;
  if (!at) return null;
  return <div ref={box} role="menu" aria-label="Settings" data-testid="settings-menu" data-viewer-ok="1" onKeyDown={keys}
    style={{ position: "fixed", left: 14, bottom: at.bottom, width: 318, maxHeight: at.max, overflowY: "auto", zIndex: 260, boxSizing: "border-box", background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 16, boxShadow: T.shadowLg, padding: "12px 0 10px" }}>
    <style>{`.settings-menu-row:hover,.settings-menu-row:focus-visible{background:${T.bg2}!important}`}</style>
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "6px 20px 12px" }}>
      <span aria-hidden="true" style={{ width: 36, height: 36, borderRadius: "50%", background: T.inkFill, color: T.wordmark, display: "grid", placeItems: "center", fontSize: 13, fontWeight: 700, flexShrink: 0 }}>
        {String(user.name || user.email || "You").split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase()}</span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontSize: 15, fontWeight: 600 }}>{user.name || "You"}</span>
        <span style={{ display: "block", fontSize: 12.5, color: T.ink3, overflowWrap: "anywhere" }}>{[user.email, roleWord(user.role)].filter(Boolean).join(" · ")}</span></span>
    </div>
    {signer?.missing && <button type="button" role="menuitem" data-menu-item="" data-testid="settings-menu-signer" onClick={() => choose(open("brandkit", "signs"))}
      style={{ display: "block", width: "calc(100% - 28px)", margin: "0 14px 8px", textAlign: "left", background: T.wash, border: "none", borderLeft: "3px solid " + T.mark, borderRadius: 9, padding: "10px 12px", fontFamily: "inherit", color: T.ink, cursor: "pointer" }}>
      <span style={{ display: "block", fontSize: 13.5, fontWeight: 600 }}>Choose who signs your letters.</span>
      <span style={{ fontSize: 13, color: T.ink3 }}>{waitingWords(signer)} <span style={{ color: T.greenText, fontWeight: 700 }}>Choose →</span></span></button>}
    {row("settings-menu-all", Gear, "All settings", "", open())}
    {row("settings-menu-profile", UserRound, "My profile", "", open("preferences", "profile"))}
    {row("settings-menu-email", Mail, MORNING_ROW, mail ? (mail.on ? "On · " + hourLabel(mail.hour).replace(":00", "") : "Off") : "", open("preferences", "myemail"))}
    <div style={{ padding: "8px 20px 10px" }}>
      <div id="settings-menu-look" style={{ fontSize: 12.5, color: T.ink3, marginBottom: 6 }}>Appearance</div>
      <div role="group" aria-labelledby="settings-menu-look" style={{ display: "flex", background: T.bg, borderRadius: 9, padding: 3 }}>
        {LOOKS.map(([id, label]) => { const on = look.theme === id;
          return <button key={id} type="button" role="menuitemradio" aria-checked={on} data-menu-item="" data-testid={"settings-menu-look-" + id}
            onClick={() => { setBad(""); saveLook({ theme: id }).catch(e => setBad(errorMessage(e, "That did not save, so it was put back. Try again."))); }}
            style={{ flex: "1 1 auto", border: "none", borderRadius: 7, padding: "6px 8px", fontFamily: "inherit", fontSize: 13, fontWeight: on ? 700 : 500, cursor: "pointer", whiteSpace: "nowrap", background: on ? T.inkFill : "transparent", color: on ? T.onFill : T.ink }}>{label}</button>; })}
      </div>
      {bad && <div role="status" style={{ fontSize: 12.5, color: T.ink, marginTop: 6 }}>{bad}</div>}
    </div>
    {customize && row("settings-menu-customize", ListChecks, "Customize your menu", "", customize)}
    <div style={line}/>
    {isAdmin && row("settings-menu-billing", Wallet, "Plan and billing", charge ? "Next charge " + charge : "", open("billing"))}
    {!viewer && row("settings-menu-team", Users, "Team", team ? (team === 1 ? "1 person" : team + " people") : "", open("team"))}
    {row("settings-menu-whatsnew", Star, "What's new", fresh ? "New" : "", () => tellBar("whatsnew"))}
    {row("settings-menu-help", CircleHelp, "Help", "", () => tellBar("help"))}
    <div style={line}/>
    {many && row("settings-menu-switch", ArrowLeftRight, "Switch organization", "", () => tellBar("switch"))}
    {row("settings-menu-signout", LogOut, "Sign out", "", logout)}
  </div>;
}
