# SEARCH-1 · The page people find when they search "steward crm" (2026-12-29)

**Invariant:** no address of the old white Platform, CRM or Agent page shows the old design, and the page
found by searching "steward crm" says Steward CRM in its title, its heading and its page data.

**Why.** The old page at /crm was second on Google for "steward crm". Jonathan wanted the old design
gone and the search place kept, and in time improved.

**What was decided:**
- **/crm keeps its address and takes the front door's look** (`front/Crm.jsx`), rather than redirecting to
  /how-we-help. A redirect hands the place to a page whose title and address never say "CRM", which
  could cost it. The words are the old page's approved ones, on How we help's cards.
- **/platform and /agent redirect to /crm for good** (vercel.json, and main.jsx inside the app). They were the
  same old design and competed with it. /volunteer, /connections and /onboarding hold facts no newer page has, so they stay.
- **Home's title says what Steward is** ("Donor CRM and stewardship for small nonprofits"). Its heading is unchanged.
- **Page data:** the site's name with "Steward CRM" as its other name, and the software on /crm. No price
  and no rating in it: the site shows no price, and there is no rating to show.
- **Links to /crm** from Home's CRM door, How we help and every footer.

**Checked and already right:** one canonical address (www) on every page, the site map, robots.txt, one h1 a page, unique
titles and descriptions. The bare domain's redirect is a temporary one (307), set in Vercel: `docs/needs-jonathan/SEARCH-1.md`.

**Left:** the features, guides, articles, glossary, help and other older pages still wear the older design.
