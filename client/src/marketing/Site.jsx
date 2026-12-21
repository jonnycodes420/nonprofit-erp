// LANDING-2, LANDING-6 · every marketing page, inside the one shell (front/Shell.jsx): the nav,
// the fade between pages and the footer come from there and nowhere else. The five front-door
// pages (Home, Who we are, How we help, The Steward way, Talk with us) draw on the dark ground
// (front/front.css); the older pages (/platform, /crm, /pricing and the rest) left the nav but stay
// live and in the sitemap, on their own white .mk ground (site.css) under the same nav.
// Type is self-hosted (marketing/fonts and, for the older pages' DM Sans, public/fonts/app-fonts.css): no Google Fonts.
import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import "./site.css";
import "./content.css";
import "./front/front.css";
import { useHead } from "./lib";
import { PAGES, FRONT_PAGES } from "./pages";
import FrontShell from "./front/Shell";

// The marketing ground is ink. index.html paints body ink for the app too; this keeps it while
// the site is mounted and gives back whatever was there after.
const GROUND = "#0A120C";

function useMarketingDocument() {
  useEffect(() => {
    // The app's own faces (App.jsx loads the same file); the prerendered pages carry them inline.
    if (!document.querySelector("style[data-app-fonts]") && !document.querySelector('link[href="/fonts/app-fonts.css"]')) {
      const l = document.createElement("link");
      l.rel = "stylesheet"; l.href = "/fonts/app-fonts.css";
      document.head.appendChild(l);
    }
    const prev = document.body.style.background;
    document.body.style.background = GROUND;
    return () => { document.body.style.background = prev; };
  }, []);
}

// Top of the page on every new route; to the named section when the link
// carries a #hash (e.g. /connections#api).
function useScrollOnRoute() {
  // POLISH-15: `key` too, so a second click on the same link (the footer's
  // "How it works" on /pricing#how-it-works) scrolls there again.
  const { pathname, hash, key } = useLocation();
  useEffect(() => {
    if (hash) {
      const el = document.getElementById(hash.slice(1));
      if (el) { window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 120 }); return; }
    }
    window.scrollTo(0, 0);
  }, [pathname, hash, key]);
}

export default function MarketingPage({ route }) {
  useMarketingDocument();
  useScrollOnRoute();
  useHead(route);
  const Page = PAGES[route.page];
  return <FrontShell page={route.page} front={FRONT_PAGES.has(route.page)}><Page slug={route.slug} /></FrontShell>;
}
