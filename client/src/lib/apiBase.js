// lib/apiBase.js · SPLIT-6. The API's address, alone. api.js re-exports it;
// the public giving page (giveMain.jsx, Donate and what it draws) imports it
// from here, so the page a donor opens loads none of the CRM's API client
// (its write announcements, unsaved-edit guard, Home's reads, the portfolio
// routes). scripts/prerender.mjs reads this line for the app's preloader.
export const API = import.meta.env.VITE_API_URL || "https://nonprofit-erp-production.up.railway.app";
