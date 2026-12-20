import { T } from "../shared";
import { AskHero } from "../AskRail";
import { openTellSteward } from "../TellStewardOpen";
import { Suspense, lazy } from "react";
import { retryImport } from "../../lib/lazyRetry";
import { MOVES_WAIT, HomeWeekView } from "./homeParts";

export function homeHead({ scoped, onMovesSettled, onWeekData, agentDaily, cancelEdit, data, editMode, enterEdit, firstName, greeting, homeDay, isReadOnly, layout, loadThreads, noDonorsYet, onNavigate, resetLayout, sampleStatus, saveEdit, setupFirst, surface, threadScope, todayLongStr, todayStr }) {
  // ACCESS-3: someone who sees only their own people gets their own header.
  if (scoped && surface === "home") return scopedHead({ agentDaily, cancelEdit, data, editMode, enterEdit, firstName, greeting, homeDay, isReadOnly, layout, loadThreads, resetLayout, saveEdit, threadScope, todayLongStr });
  return (
      <>
      {/* COMMS-4: the greeting, the day and the org are Home's hero (home/HomeHero.jsx), as every hub opens.
          The board keeps its own line and its Edit. */}
      {surface!=="home"&&(
        <div className="home-head" style={{display:"flex",alignItems:"center",gap:16,padding:0,minHeight:22}}>
          <div style={{flex:1,minWidth:0,fontSize:12.5,color:T.ink3}}>{surface==="board"&&!editMode?`As of ${todayStr}. Numbers a board can read.`:""}</div>
          <div aria-hidden={layout===undefined||undefined} style={{display:"flex",alignItems:"center",gap:16,flexShrink:0,visibility:layout===undefined?"hidden":undefined}}>
            {editMode?(
              <>
                <button onClick={resetLayout} style={{background:"transparent",border:"none",padding:0,color:T.ink3,fontSize:12,fontWeight:700,cursor:"pointer"}}>Reset to default</button>
                <button onClick={cancelEdit} style={{background:"transparent",border:"none",padding:0,color:T.ink3,fontSize:12,fontWeight:700,cursor:"pointer"}}>Cancel</button>
                <button onClick={saveEdit} style={{background:"transparent",border:"none",padding:0,color:T.greenDk,fontSize:12,fontWeight:800,cursor:"pointer"}}>Done</button>
              </>
            ):<button onClick={enterEdit} aria-label="Edit Home layout, reorder or hide sections" disabled={layout===undefined}
                style={{background:"transparent",border:"none",padding:0,color:T.greenDk,fontSize:12,fontWeight:700,cursor:"pointer"}}>Edit</button>}
          </div>
        </div>
      )}

      {/* HOME-TIDY 2 — THE CALL TO ACTION, UNDER THE GREETING. One box to ask
          a question or tell Steward what to do (the Agent's input moved here),
          over the two doors, Why and What, each saying what it is. */}
      {surface==="home"&&!editMode&&(
        <div style={{padding:0}}>
          {/* HOME-3 — the old "For you today" card and the Why and What doors
              are gone: pace is the sentence above, the moves are the deck below. */}
          <AskHero isReadOnly={isReadOnly} onStepTaken={()=>loadThreads(threadScope)} day={homeDay} doors={false}
            agent={{available:true,line:agentDaily&&agentDaily.line,
              onSend:t=>openTellSteward(null,{text:t,send:true}),
              onOpen:()=>openTellSteward(null)}}/>
        </div>
      )}
      {surface==="home"&&!editMode&&(
        <div style={{padding:0,marginTop:6}}>
          {setupFirst&&<div style={{marginBottom:18}}>{setupFirst}</div>}
          <div id="home-big-jobs"/>{/* FIX-71: a big import or undo shows here, above the five (home/BigJobs.jsx) */}
          {/* HOME-7: this week's five; the moves deck is its See all */}
          <Suspense fallback={MOVES_WAIT}><HomeWeekView onNavigate={onNavigate} isReadOnly={isReadOnly} noDonors={noDonorsYet} importAbove={!!setupFirst} onSettled={onMovesSettled} onData={onWeekData}
            sample={sampleStatus&&!sampleStatus.hasSampleData&&!isReadOnly}/></Suspense>
        </div>
      )}
      </>
  );
}


// ACCESS-3 · someone who sees only their own people: their own header and
// Ask (PortfolioCard.jsx ScopedHomeHead), loaded only for them, so everyone
// else's first look is not one byte heavier. Its place is held meanwhile.
const ScopedHomeHeadLater = lazy(() => retryImport(() => import("./PortfolioCard")).then(m => ({ default: m.ScopedHomeHead })));
function scopedHead(p) {
  return <Suspense fallback={<div aria-hidden="true" style={{ minHeight: 180 }}/>}><ScopedHomeHeadLater {...p}/></Suspense>;
}
