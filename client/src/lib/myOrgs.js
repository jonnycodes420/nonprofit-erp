// lib/myOrgs.js · ACCESS-1. The orgs this person is in, for the account menu.
import { useState, useEffect } from "react";
import { apiFetch } from "../api";

// FIX-172: the last answer, so a menu opened later (More, on a phone) has its row from the start. Read again all the same.
let held = { token: null, orgs: null };
const token = () => { try { return localStorage.getItem("npe_token"); } catch { return null; } };

// The orgs this person is in. Null until read; [] when the read failed.
export function useMyOrgs(enabled = true) {
  const [orgs, setOrgs] = useState(() => (enabled && held.orgs && held.token === token() ? held.orgs : null));
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const asked = token();
    apiFetch("/me/orgs").then(r => { held = { token: asked, orgs: (r && r.orgs) || [] }; if (live) setOrgs(held.orgs); }).catch(() => { if (live) setOrgs([]); });
    return () => { live = false; };
  }, [enabled]);
  return orgs;
}
