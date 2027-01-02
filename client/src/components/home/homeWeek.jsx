// home/homeWeek.jsx · HOME-7 item 6. HOME, PUT TOGETHER.
//
// The work column under the header: the finished gifts (FIX-108), the tabbed panel, then Major gifts and
// Planned giving side by side, then the bottom row (Recent gifts, Drift). The
// rail: setup (mid-way), then Today, Year-end so far, Retention,
// Your givers and Connections, and SEND-GATE-2's mail line at its foot. One grid
// (homeGrid.js): on a phone the greeting, the five, the panel, the two cards,
// then the rail. Dashboard.jsx calls these from where it drew the old stack.
import { HomePanel, HomeBottomRow } from "./HomePanel";
import { lazy, Suspense, useState } from "react";
import { retryImport } from "../../lib/lazyRetry";
import { MajorPlanned, RailCards } from "./HomeCards";
import FinishedGifts from "./FinishedGifts";
export { default as HomeHero, HomeWallpaper, WALL_CSS } from "./HomeHero";   // HUB-1: the greeting on Home's wallpaper, the wallpaper, its CSS

// FIX-71: a big import or undo, its progress and its end. Most days there is none, and its code never loads.
const BigJobs = lazy(() => retryImport(() => import("./BigJobs")));

// FIX-93: a new online person whose email is on somebody in the Trash. The same: most days its code never loads.
const TrashTwins = lazy(() => retryImport(() => import("./TrashTwins")));
function TrashTwinsWhenAny(p) {
  const [held, onHold] = useState(false);
  return p.rows.length || held ? <Suspense fallback={null}><TrashTwins {...p} onHold={onHold} /></Suspense> : null;
}

// FIX-108: the last 30 days' gifts and what the unfinished ones need. Until the numbers
// are in, its space is held, so the panel under it doesn't jump. A read that failed draws nothing.
const HOLD = <div aria-hidden="true" data-testid="home-finished-hold" className="home-card fin-hold" />;
function Finished({ cards, clock, auth, ...p }) {
  if (cards === null || (cards && !cards.finished)) return null;
  if (!cards) return HOLD;
  return <FinishedGifts finished={cards.finished} toConfirm={(clock && Number(clock.waiting)) || 0} role={auth && auth.user && auth.user.role} {...p} />;
}

// "See all" on the Planned card opens the four-tab deck (home/WeekFive.jsx listens) at its Planned tab.
const openDeck = tab => {
  window.dispatchEvent(new CustomEvent("steward:home-deck", { detail: tab }));
  const el = document.querySelector('[data-testid="home-five"], [data-testid="home-five-all"]');
  if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" });
};

export function homeWork({ thankYouReady = null, threadSection, setPlanFor, auth, today, threadList, threadStat, threadsData, finishRow, setRailView, setThreadAllOpen, railReads, weekData, thankYouSection, onNavigate, openProfile, isReadOnly }) {
  const cards = railReads && railReads.cards;
  const drift = weekData ? weekData.drift : null;
  // NUMBERS-13 item 3: "See all N in the Thread" opens the Thread's own full list, from its first row, with each
  // band's true total (the fleet: it swapped the right rail into another list, which left out the first person).
  const seeThread = () => {
    if (setThreadAllOpen) setThreadAllOpen(true); else setRailView({ kind: "list", key: "open" });
    setTimeout(() => {
      const el = document.querySelector('[data-testid="home-thread-all"]') || document.querySelector('[data-testid="home-week"]');
      if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);
  };
  return (
    <div data-testid="home-week" style={{ display: "flex", flexDirection: "column", gap: "var(--h-4, 24px)" }}>
      {cards && cards.jobs && cards.jobs.length > 0 && <Suspense fallback={null}><BigJobs first={cards.jobs} onNavigate={onNavigate} /></Suspense>}
      {cards && cards.trashTwins && <TrashTwinsWhenAny rows={cards.trashTwins.rows} isAdmin={!!(auth && auth.user && auth.user.role === "admin")} isReadOnly={isReadOnly} />}
      <Finished cards={cards} clock={railReads && railReads.clock} auth={auth} isReadOnly={isReadOnly} onNavigate={onNavigate} openProfile={openProfile} />
      <HomePanel userId={auth && auth.user && auth.user.id} today={today} threads={threadList} threadOpen={threadsData && !threadsData.failed ? (threadStat && threadStat.open) || 0 : null}
        threadNode={threadSection} finishRow={finishRow} onSeeThread={seeThread} onPlan={setPlanFor ? () => setPlanFor({ donor: null }) : null} cards={cards} drift={drift} thankYouDrafts={thankYouSection} thankYouReady={thankYouReady} onNavigate={onNavigate} openProfile={openProfile} isReadOnly={isReadOnly} isAdmin={!!(auth && auth.user && auth.user.role === "admin")} />
      <MajorPlanned cards={cards} planned={weekData ? weekData.planned : null} onNavigate={onNavigate} openProfile={openProfile} onSeePlanned={() => openDeck("planned")} />
      <HomeBottomRow cards={cards} drift={drift} openProfile={openProfile} onNavigate={onNavigate} isAdmin={!!(auth && auth.user && auth.user.role === "admin")} />
    </div>
  );
}

export function homeRailMain({ railReads, taskCounts, tasksIn, OwnersCard, onNavigate, openProfile, isAdmin, isReadOnly }) {
  return <RailCards cards={railReads.cards} taskCounts={taskCounts} tasksIn={tasksIn} owners={railReads.owners} OwnersCard={OwnersCard} onNavigate={onNavigate} openProfile={openProfile} isAdmin={isAdmin} isReadOnly={isReadOnly} />;
}
