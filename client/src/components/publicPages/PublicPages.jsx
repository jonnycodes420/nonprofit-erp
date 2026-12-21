// publicPages/PublicPages.jsx · DONOR-1. EVERY PAGE AN ORG RUNS, UNDER ONE ENTRY.
//
// The switch at the top: Your pages · Templates · Brand and photos.
//   Your pages        GET /public-pages            (YourPages.jsx)
//   Templates         GET /public-pages/templates  (TemplatesView.jsx)
//   Brand and photos  GET /public-pages/brand      (BrandPhotos.jsx)
// The brand is read once and handed to the other two, so every thumbnail wears
// the org's own colours and logo. The view rides the address (?view=), and the
// page editor opens Templates on one page with ?view=templates&page=<id>.
import { useState } from "react";
import { useAuth } from "../../main";
import { T } from "../shared";
import { SkeletonPage } from "../Skeleton";
import { urlParam } from "../../lib/appUrls";
import { h1, lede, card, FONT, useRead, Segments } from "./ppParts";
import YourPages from "./YourPages";
import TemplatesView from "./TemplatesView";
import BrandPhotos from "./BrandPhotos";

const VIEWS = [
  { key: "pages", label: "Your pages" },
  { key: "templates", label: "Templates" },
  { key: "brand", label: "Brand and photos" },
];

function Failed({ err, retry }) {
  return (
    <div role="alert" style={{ ...card, fontSize: 14, color: T.ink }}>
      {err} <button type="button" onClick={retry} style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, cursor: "pointer", textDecoration: "underline", fontFamily: "inherit" }}>Try again</button>
    </div>
  );
}

export function PublicPages({ isReadOnly, onNavigate }) {
  const { auth } = useAuth();
  const orgName = (auth && auth.org && auth.org.name) || "";
  const isAdmin = !!(auth && auth.user && auth.user.role === "admin");
  const [view, setViewState] = useState(() => {
    const v = urlParam("publicpages", "view");
    return VIEWS.some(x => x.key === v) ? v : "pages";
  });
  const [editingPageId] = useState(() => urlParam("publicpages", "page"));
  const setView = v => {
    setViewState(v);
    const qs = new URLSearchParams(window.location.search);
    if (v === "pages") qs.delete("view"); else qs.set("view", v);
    if (v !== "templates") qs.delete("page");
    const s = qs.toString();
    window.history.replaceState(window.history.state, "", window.location.pathname + (s ? "?" + s : ""));
  };
  const [pages, reloadPages] = useRead(view === "pages" ? "/public-pages" : null, ["org", "gift", "event", "person", "volunteer"]);
  const [templates, reloadTemplates] = useRead(view === "templates" ? "/public-pages/templates" : null, ["org"]);
  const [brand, reloadBrand, setBrand] = useRead("/public-pages/brand", ["org"]);
  const brandData = brand.data || { colours: {} };

  let body;
  if (view === "pages") {
    body = pages.loading ? <SkeletonPage tiles={0} rows={5} label="Loading your pages"/>
      : pages.err ? <Failed err={pages.err} retry={reloadPages}/>
      : <YourPages data={pages.data} brand={brandData} orgName={orgName} isReadOnly={isReadOnly} onNavigate={onNavigate} onStartNew={() => setView("templates")}/>;
  } else if (view === "templates") {
    body = templates.loading ? <SkeletonPage tiles={4} rows={0} label="Loading templates"/>
      : templates.err ? <Failed err={templates.err} retry={reloadTemplates}/>
      : <TemplatesView data={templates.data} brand={brandData} isReadOnly={isReadOnly} onNavigate={onNavigate} editingPageId={editingPageId}/>;
  } else {
    body = brand.loading ? <SkeletonPage tiles={0} rows={6} label="Loading your brand"/>
      : brand.err ? <Failed err={brand.err} retry={reloadBrand}/>
      : <BrandPhotos data={brand.data} setData={d => setBrand({ loading: false, data: d, err: "" })} reload={reloadBrand}
          orgName={orgName} isAdmin={isAdmin} isReadOnly={isReadOnly} onNavigate={onNavigate}/>;
  }
  return (
    <div data-testid="public-pages" style={{ fontFamily: FONT, maxWidth: 1180, margin: "0 auto" }}>
      <h1 style={h1}>Public pages</h1>
      <p style={lede}>Every page your donors, members and volunteers see, the looks they can wear, and the brand they all share.</p>
      <Segments label="Public pages" testid="pp-switch" items={VIEWS} value={view} onChange={setView}/>
      {body}
    </div>
  );
}

export default PublicPages;
