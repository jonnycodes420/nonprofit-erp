// lib/homeInShell.js · SPLIT-6. A build hint: no code of its own runs here.
//
// Home (components/Dashboard.jsx) is a lazy section now, loaded when it is
// opened, so a first load on another page downloads none of it. The parts Home
// shares with other sections (the Thread's menus, the mail types' read, the
// sticky Ask rail, the morning brief, goal rows, the mailbox banner and a few
// word helpers) were in App's chunk while Home was. Once Home left, Rollup cut
// them into ten small chunks, one per set of sections that use each, and Home's
// first look downloaded about 8 KB more of the same code (and ten requests).
// App.jsx re-exports one name from each (`export * from`), and App is loaded by
// a dynamic import, which keeps every export it has: so these modules stay in
// App's chunk, where every section already finds them, exactly as before.
// Home's own code (Dashboard.jsx and components/home/) stays out.
// A bare `import "x"` would not do: Rollup drops a module nothing uses.
export { useMailTypes } from "./mailTypes";
export { MailboxBanner } from "../components/MailboxBanner";
export { GoalRow } from "../components/GoalRow";
export { ThreadDismissMenu } from "../components/ThreadMenus";
export { AskButtons } from "../components/AskRail";
export { SERIF as MORNING_BRIEF_SERIF } from "../components/MorningBrief";
export { displayName } from "../../../shared/displayName.js";
export { periodWords } from "../../../shared/periodWords.js";
export { agoPhrase } from "../../../shared/homeNote.js";
export { useMorningEmail } from "./morningEmail";
export { useStickyTop } from "./stickyRail";
export { PROFILE_KINDS } from "./profileRefresh";
// FIX-61: four small parts Home always needs. As chunks of their own they cost no bytes but a wait each: a phone on slow 4G
// fetches six files at a time, and Home was ready 0.29 s later for them.
export { SuggestedAskLine } from "../components/SuggestedAskLine";
export { openRecentChanges } from "./openRecentChanges";
export { UNDONE } from "./recentUndo";
