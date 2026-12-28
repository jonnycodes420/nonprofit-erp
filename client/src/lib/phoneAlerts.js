// client/src/lib/phoneAlerts.js · FIX-119. WHAT THIS BROWSER CAN DO ABOUT ALERTS, and turning them on in it.
//
// The phone is asked for permission in turnOn alone, which only the button in Settings calls. Nothing here runs on a giving
// page. The address the browser hands over goes to the server once and is kept nowhere here.
import { apiFetch } from "../api";

const agent = () => (typeof navigator === "undefined" ? "" : navigator.userAgent || "");
const isApple = () => /iPhone|iPad|iPod/.test(agent()) || (/Macintosh/.test(agent()) && navigator.maxTouchPoints > 1);   // an iPad calls itself a Mac
const onHomeScreen = () => navigator.standalone === true || (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
const canAlert = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
export const onPhone = () => isApple() || /Android/.test(agent());

// "home-screen" (an iPhone, in Safari) · "cannot" · "blocked" · "ready"
export function browserState() {
  if (isApple() && !onHomeScreen()) return "home-screen";
  if (!canAlert()) return "cannot";
  return Notification.permission === "denied" ? "blocked" : "ready";
}

const bytes = key => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const worker = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error("Steward is still starting. Try again in a moment.")), 10000))]);

// From the button. Answers the card's new state, or null when the person did not say yes.
export async function turnOn(publicKey) {
  if ((await Notification.requestPermission()) !== "granted") return null;
  const reg = await worker(), ask = { userVisibleOnly: true, applicationServerKey: bytes(publicKey) };
  let sub;
  try { sub = await reg.pushManager.subscribe(ask); }
  catch (e) {   // signed up before, under a key pair Steward no longer has
    const old = await reg.pushManager.getSubscription();
    if (!old) throw e;
    await old.unsubscribe();
    sub = await reg.pushManager.subscribe(ask);
  }
  const { endpoint, keys } = sub.toJSON();
  return apiFetch("/me/phone-alerts/devices", { method: "POST", body: JSON.stringify({ endpoint, keys }) });
}

const current = async () => {
  if (!canAlert() || Notification.permission !== "granted") return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
};
// Signed in on a browser that has alerts: they now belong to this sign-in (and to nobody who used this browser before).
export async function sayHere() {
  try { const sub = await current(); if (sub) await apiFetch("/me/phone-alerts/here", { method: "POST", body: JSON.stringify({ endpoint: sub.endpoint }) }); } catch { /* the next sign-in says it */ }
}
