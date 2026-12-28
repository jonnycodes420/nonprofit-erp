// STAGE-4 · WHAT LANDED ON STAGING WHILE THE FLEET WALKED IT, FOR /ops's SHIP CARD.
//
// Staging deploys every green merge until 1:00 AM ET (scripts/lib/stagingWindow.js), and the
// fleet starts walking at 11:30 PM, so a build can land mid-walk. The fleet re-checks it from
// its docs/fleet/ file (docs/fleet/README.md), and this is the list that names it.
//
// One source: the `staging/walk` statuses ci.yml's deploy-staging writes on each commit.
// "Deploying to staging" opens a deploy; "Live on staging" (written once staging serves the
// commit) is when it landed; "The staging deploy failed" and "Vercel refused the website" mean it did not. A deploy from before
// STAGE-4 has no "Live" status: its walk's result proves it landed, and the time is its start.
// Read-only: GitHub is only read, and nothing is stored.
//
//   nightOf(at)                 → "2026-12-15", the morning of the fleet night `at` is in, or null by day
//   lastNight(now)              → the fleet night under way, or the last one that ended
//   landingsIn(statuses)        → [{ at, frontendOnly }] each time this commit reached staging
//   landedDuringWalk({ gh, repo, now, live }) → { night, rows } newest first
"use strict";

const TZ = "America/New_York";
const WALK_START = 23 * 60 + 30, WALK_END = 7 * 60 + 30;   // the fleet's night, on the ET wall clock
const WALK_CONTEXT = "staging/walk";
const FLEET_FILE = /^docs\/fleet\/((?!README\.md$)[A-Za-z0-9-]+)\.md$/;

function wall(at) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = t => p.find(x => x.type === t).value;
  return { day: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}
const shiftDay = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

function nightOf(at) {
  const w = wall(at);
  if (w.minutes >= WALK_START) return shiftDay(w.day, 1);
  return w.minutes < WALK_END ? w.day : null;
}
const lastNight = now => nightOf(now) || wall(now).day;
const clock = at => `${new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(at).replace(/\s/g, " ")} ET`;

function landingsIn(statuses) {
  const mine = (statuses || []).filter(s => s && s.context === WALK_CONTEXT)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || (a.id || 0) - (b.id || 0));
  const out = [];
  let open = null;   // a deploy that has started and has not shown it landed
  for (const s of mine) {
    const says = String(s.description || ""), at = new Date(s.created_at);
    if (/^Deploying to staging/.test(says)) open = { at, frontendOnly: false };
    else if (/^(The staging deploy failed|Vercel refused the website)/.test(says)) open = null;   // FIX-158: refused, nothing landed
    else if (/^(Frontend live|Live) on staging/.test(says)) { out.push({ at, frontendOnly: /^Frontend/.test(says) }); open = null; }
    else if (open && s.state !== "pending") { out.push(open); open = null; }
  }
  return out;
}

const CACHE_MS = 10 * 60 * 1000;
let cached = null;   // { key, at, value }: the last answer, good while staging serves the same commits

async function landedDuringWalk({ gh, repo, now = new Date(), live = "" }) {
  const night = lastNight(now);
  const key = `${night}|${live}`;
  if (cached && cached.key === key && now - cached.at >= 0 && now - cached.at < CACHE_MS) return cached.value;
  // Merged from the noon before (UTC) to past 7:30 AM: nothing merged later can have landed that night.
  const since = `${shiftDay(night, -1)}T12:00:00Z`, until = `${night}T13:00:00Z`;
  const commits = await gh(`/repos/${repo}/commits?sha=main&since=${since}&until=${until}&per_page=100`);
  const deploys = [];   // newest first, each commit that reached staging
  for (let i = 0; i < commits.length; i += 8) {
    const part = commits.slice(i, i + 8);
    const read = await Promise.all(part.map(c => gh(`/repos/${repo}/commits/${c.sha}/statuses?per_page=100`)));
    part.forEach((c, j) => { const landings = landingsIn(read[j]); if (landings.length) deploys.push({ c, landings }); });
  }
  const rows = [];
  for (let i = 0; i < deploys.length; i++) {
    const { c, landings } = deploys[i];
    const inWalk = landings.filter(l => nightOf(l.at) === night);
    if (!inWalk.length) continue;
    // One deploy carries every merge since the deploy before it, so it names every one's fleet file.
    const before = deploys[i + 1];
    const diff = await gh(before ? `/repos/${repo}/compare/${before.c.sha}...${c.sha}` : `/repos/${repo}/commits/${c.sha}`);
    const files = (diff.files || []).filter(f => f.status !== "removed").map(f => FLEET_FILE.exec(f.filename)).filter(Boolean);
    rows.push({ sha: c.sha, title: String((c.commit && c.commit.message) || "").split("\n")[0],
      landings: inWalk.map(l => ({ at: l.at.toISOString(), time: clock(l.at), frontendOnly: l.frontendOnly })),
      fleet: files.map(m => ({ build: m[1], url: `https://github.com/${repo}/blob/${c.sha}/docs/fleet/${m[1]}.md` })) });
  }
  const value = { night, rows };
  cached = { key, at: now, value };
  return value;
}

module.exports = { nightOf, lastNight, landingsIn, landedDuringWalk, clock };
