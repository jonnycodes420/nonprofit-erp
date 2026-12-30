// SPLIT-2: moved VERBATIM from DonorProfile.jsx (its lines 1145-1273): the profile's
// state and handlers for this part, as a hook the profile calls in the same place,
// so every hook runs in the same order. Nothing it does changed.
// Tests read it through readSource("client/src/components/DonorProfile.jsx").
import { RAIL_LABEL, RailSection } from "../ProfileRail";
import { T, fmtFull, firstNameOf } from "../shared";
import { displayDateShort } from "../../../../shared/displayDate";
import { PROPOSAL_STAGE_LABEL, lateWords } from "./profileShared";
import { stepAgainstProposals } from "../../../../shared/nextStepAgree.js";
import { MEETING_ACTION } from "../MeetingPanels";
import { SuggestedAskLine } from "../SuggestedAskLine";
import { PutItOnMyCalendar, ThreadDismissMenu } from "../LogConversation";
import { EditedMarker } from "../RecordHistory";
import OpenPledgeBanner from "../OpenPledgeBanner";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { ProfileNextMove } from "../Insights";
import DateInput from "../inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import { endOnName } from "../../../../shared/endOnName.js";   // POLISH-12: "Inc." takes no second period
import { useState } from "react";

export function useProfileRail({ donor, isReadOnly, rel, setLogMeeting, stepEdit, setStepEdit, stepBusy, dpThread, dpItems, setConvoOpen, setPlanOpen, openProposals, proposalsKnown, loadDpThread, saveStep, deleteStep, snoozing, snoozeErr, snoozeThread, callName, setDpTab, pledges, setAddGiftForm, setAddGiftOpen, tasks, gifts, giftLoading, giftReadErr, giftsFull, tlCounts, getAI, org, setSuggestOpen, isTeam, openForNextMove }) {
  // HONEST-6 item 5 (fleet: "Profile Next banner now names every gift (the right rail Next step card still names only
  // one)"): the banner's own words for the gifts waiting for thanks (server/insights/afterMove.js), handed up by it, so
  // the rail's thank-you step names the same gifts.
  const [afterMove,setAfterMove]=useState(null);
  const thankStep=it=>!!(afterMove&&afterMove.thank&&afterMove.thankWords&&it.lastTouch&&it.lastTouch.kind==="gift"&&/thank/i.test((it.nextStep&&it.nextStep.label)||"")&&!dpItems.some(x=>x.kind==="task"&&x.thankYou));
  // FIX-285: a gift whose thank-you is a task has a line of its own, so the step names its own gift only (above), and the card says what is on it.
  const nextLabel=!(afterMove&&afterMove.thank)||!dpItems.length?"Next step":dpItems.every(it=>it.thankYou)?"The thank-you":dpItems.some(it=>it.thankYou)?"Next step":"After you thank them";

  // One Mark done for a step and for a gift's own thank-you. HONEST-12 item 4: both ask "Was X thanked?" first, with Undo (lib/completeTask.js, loaded on press).
  const markDone=it=>{const task=it.kind==="task";
    const press=async()=>{try{const L=await import("../../lib/completeTask");await (task?L.completeTask({id:it.id,title:it.nextStep.label},{after:loadDpThread}):L.doneStep({threadId:it.id,label:it.nextStep.label}));}catch(e){window.alert(errorMessage(e,"That step could not be marked done."));}loadDpThread();};
    return <button onClick={press} disabled={isReadOnly} data-testid={task?"dp-thanks-done":"dp-mark-done"} aria-label={task?`Mark done: ${it.nextStep.label}`:undefined}
      style={{background:T.white,border:"1.5px solid "+T.ink,borderRadius:9,padding:"9px 14px",color:T.ink,fontSize:13,fontWeight:700,cursor:isReadOnly?"not-allowed":"pointer",opacity:isReadOnly?0.5:1,alignSelf:"flex-start"}}>Mark done</button>;};

  // ── PROFILE-2 Part 3 · three nodes that move on a phone: the next move and
  // the rail's Next step and Open pledge sit above the tabs at 390.
  const railNextNode=<div data-testid="dp-next" style={{display:"flex",flexDirection:"column",gap:10}}>
              {/* FIX-66 item 4: ONE Next line on the profile. While a gift waits for thanks the main column's line is the
                  Next (thank first, shared/numbers/nextMove.js); the rail's open step comes after it and says so, unless it is itself a thank-you (FIX-285). */}
              <h4 style={RAIL_LABEL} data-testid="dp-next-label">{nextLabel}</h4>
              {dpItems.length>0?(
                <div data-testid="dp-open-items" style={{background:T.white,border:"1px solid "+T.bg3,borderLeft:"4px solid "+(dpItems.some(x=>x.overdue)?T.gold500:T.greenDk),borderRadius:10,padding:"16px 18px",display:"flex",flexDirection:"column",gap:14}}>
                  {dpThread?.snoozedUntil&&<div style={{fontSize:11,color:T.ink3}}>Set aside until {displayDateShort(dpThread.snoozedUntil,new Date())}</div>}
                  {dpItems.map(it=>(
                    <div key={it.id} data-open-item={it.kind} style={{display:"flex",alignItems:"center",gap:16,flexWrap:"wrap"}}>
                      <div style={{flex:"1 1 240px",minWidth:0}}>
                        {(()=>{
                          // FIX-24 2c: with no proposal open, the step is to write it.
                          const ag=proposalsKnown?stepAgainstProposals(it.nextStep.label,openProposals.length):{label:it.nextStep.label,changed:false};
                          return <>
                            <div style={{fontSize:16,fontWeight:700,color:T.ink,marginBottom:4}}>{ag.label}</div>
                            {ag.changed&&<div data-testid="dp-step-agree" style={{fontSize:12.5,color:T.ink3,lineHeight:1.5,marginBottom:4}}>{ag.why}</div>}
                          </>;
                        })()}
                        {it.suggestedAsk&&!(afterMove&&afterMove.thank)&&<SuggestedAskLine ask={it.suggestedAsk} style={{marginBottom:4}}/>}
                        <div style={{fontSize:13,color:T.ink3,lineHeight:1.5}}>
                          {/* POLISH-2: lateness is said once. A late step reads "2 days
                              late", not that plus "day 4" plus "Overdue Oct 10". */}
                          {it.lastTouch?.line?<>&ldquo;{it.lastTouch.line}&rdquo;</>:thankStep(it)?<span data-testid="dp-step-thank-gifts">For {afterMove.thankWords}</span>:it.lastTouch?.kind==="gift"&&it.lastTouch.amount!=null?<>{fmtFull(it.lastTouch.amount)} received</>:(it.overdue&&/^(Overdue |\d+ days? late)/i.test(it.rank?.why||"")?null:it.rank?.why||null)}
                          {it.lastTouch?.date&&it.kind!=="task"?<> · {displayDateShort(it.lastTouch.date,new Date())}</>:null}
                          {it.lastTouch?.source?<> · {it.lastTouch.source}</>:it.lastTouch?.actor?<> · {firstNameOf(it.lastTouch.actor)}</>:null}{/* MONEY-2 item 8: a gift says its own source */}
                          {it.overdue?null:<>{" · "}{it.daysOpen>=1?`day ${it.daysOpen}`:"opened today"}</>}
                          {" "}
                          <span style={{fontWeight:700,color:it.overdue?T.brassText:T.greenText}}>
                            {it.overdue?lateWords(it.nextStep.due):<>Due {displayDateShort(it.nextStep.due,new Date())}</>}
                          </span>
                        </div>
                        {/* FIX-33 · a booked meeting IS the next step, with its two moves;
                            its prep and after tasks open the brief and the note. */}
                        {(()=>{
                          const ev=it.calendarEventId;
                          if(!ev||isReadOnly)return null;
                          const fire=action=>window.dispatchEvent(new CustomEvent(MEETING_ACTION,{detail:{action,eventId:ev}}));
                          const findMeeting=()=>[...(rel?.upcoming||[]),...(rel?.past||[])].find(m=>m.id===ev);
                          const link={background:T.white,border:"1px solid "+T.ink,borderRadius:8,padding:"6px 12px",color:T.ink,fontSize:12.5,fontWeight:700,cursor:"pointer",fontFamily:"inherit"};
                          return <div data-testid="dp-meeting-step-actions" style={{display:"flex",gap:8,marginTop:8,flexWrap:"wrap"}}>
                            {it.nextStep.type==="meeting"&&<><button type="button" data-testid="dp-meeting-prep" onClick={()=>fire("prep")} style={link}>Prep</button>
                              <button type="button" data-testid="dp-meeting-reschedule" onClick={()=>fire("reschedule")} style={link}>Reschedule</button></>}
                            {it.nextStep.type==="meeting_prep"&&<button type="button" onClick={()=>fire("prep")} style={link}>Open the brief</button>}
                            {it.nextStep.type==="meeting_after"&&<button type="button" data-testid="dp-meeting-howdid" onClick={()=>{const m=findMeeting();if(m)setLogMeeting(m);}} style={link}>How did it go?</button>}
                          </div>;
                        })()}
                        {stepEdit&&stepEdit.id===it.id&&(
                          <div data-testid="dp-step-edit" style={{display:"flex",gap:6,flexWrap:"wrap",marginTop:8}}>
                            <input aria-label="Next step" value={stepEdit.label} onChange={e=>setStepEdit({...stepEdit,label:e.target.value})} style={{flex:"1 1 160px",border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 9px",fontSize:13,fontFamily:"inherit"}}/>
                            <DateInput aria-label="Due" value={stepEdit.due} onChange={e=>setStepEdit({...stepEdit,due:e.target.value})} style={{border:"1px solid "+T.bg3,borderRadius:8,padding:"6px 8px",fontSize:13,fontFamily:"inherit"}}/>
                            <button onClick={saveStep} disabled={stepBusy||!stepEdit.label.trim()} style={{background:T.greenDk,border:"none",borderRadius:8,padding:"7px 12px",color:T.onFill,fontSize:12.5,fontWeight:700,cursor:"pointer"}}>{stepBusy?"Saving…":"Save"}</button>
                            <button onClick={()=>setStepEdit(null)} style={{background:"none",border:"none",color:T.ink3,fontSize:12.5,cursor:"pointer"}}>Cancel</button>
                          </div>
                        )}
                      </div>
                      {/* FIX-285: a gift's thank-you is finished on its own line; the step's Mark done finishes only the step. */}
                      {it.kind==="task"&&it.thankYou&&markDone(it)}
                      {it.kind!=="task"&&(
                        <div style={{display:"flex",gap:6,alignItems:"center",flexWrap:"wrap",minWidth:0}}>
                          {/* PROFILE-1 follow-up — an INK OUTLINE, not a second
                              emerald. The mockup drew this filled, and the
                              standing rule it did not account for is that
                              emerald is the ONE action colour and exactly one
                              control on a screen may mean "this is the
                              button" (BUILD-86 C.1). The header's Log a
                              conversation is that control. Caught by
                              tests/fix2-c-cream §2c, which had been skipping
                              in CI for want of a browser. */}
                          {/* FLOWS-6 (W-1110-Donors-35X): Mark done marks it done, in one click (Home's
                              rule since FLOWS-1, server/tasks/threadDone.js). It opened Log a touch, whose
                              proposed "Follow up" closed this step and opened its twin. */}
                          {markDone(it)}
                          {!isReadOnly&&<button type="button" data-testid="dp-log-too" onClick={()=>setConvoOpen(true)} style={{background:"none",border:"none",padding:"4px 2px",color:T.ink3,fontSize:11.5,textDecoration:"underline",textUnderlineOffset:2,cursor:"pointer",whiteSpace:"nowrap",fontFamily:"inherit"}}>Log a touch too</button>}
                          <button onClick={()=>snoozeThread(it)} disabled={isReadOnly||snoozing===it.id} data-testid="dp-snooze"
                            style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:9,padding:"9px 14px",color:T.ink,fontSize:13,fontWeight:700,cursor:isReadOnly?"not-allowed":"pointer",opacity:isReadOnly?0.5:1}}>{snoozing===it.id?"Snoozing…":"Snooze"}</button>
                          {/* BUILD-94 Part 5 — the same three outputs as the
                              Home row, from the same builder. */}
                          {it.kind==="thread"&&<PutItOnMyCalendar threadId={it.id} compact/>}
                          {/* FIX-14 Part 3 — the one next step is edited and deleted here.
                              POLISH-3 — in the "…" menu, with who edited it, not as a
                              row of underlined words beside the buttons. */}
                          <ThreadDismissMenu thread={it} onDone={loadDpThread}
                            extra={it.kind==="thread"&&!isReadOnly?[
                              {label:"Edit the step",testid:"dp-step-edit-btn",onClick:()=>setStepEdit({id:it.id,label:it.nextStep.label||"",due:String(it.nextStep.due||"").slice(0,10)})},
                              {label:"Delete the step",testid:"dp-step-delete",onClick:()=>deleteStep(it)},
                            ]:null}
                            footer={it.kind==="thread"&&it.edited_at?<EditedMarker item={it}/>:null}/>
                        </div>
                      )}
                    </div>
                  ))}
                  {snoozeErr&&<div style={{fontSize:12,color:T.terraText}}>{snoozeErr}</div>}
                  {/* FLOWS-6 (W-1109-Donors-41): Plan a follow-up is here while a step is open
                      too; it offers to replace the step or add another (PlanFollowUp.jsx). */}
                  {!isReadOnly&&<button type="button" data-testid="dp-next-plan" onClick={()=>setPlanOpen(true)} style={{alignSelf:"flex-start",background:"none",border:"none",padding:0,color:T.greenText,fontSize:12.5,fontWeight:700,textDecoration:"underline",textUnderlineOffset:2,cursor:"pointer",fontFamily:"inherit"}}>Plan a follow-up</button>}
                </div>
              ):openProposals.length>0?(
                /* HOTFIX-1's RULE, AND THE REASON IT IS A RULE. A donor can
                   have no thread and no task and still have an ask in flight,
                   and the first draft of this very section answered "nothing
                   is open" on exactly that record — with the proposal sitting
                   four inches below it. An open proposal IS the next step, so
                   it is named here, with what it asks for and when an answer
                   is expected. (tests/profile1-screen §6 is the guard.) */
                <div data-testid="dp-open-items" data-open-item="proposal" style={{background:T.white,border:"1px solid "+T.bg3,borderLeft:"4px solid "+T.greenLine,borderRadius:10,padding:"16px 18px",display:"flex",gap:16,alignItems:"center",flexWrap:"wrap"}}>
                  <div style={{flex:"1 1 240px",minWidth:0}}>
                    <div style={{fontSize:16,fontWeight:700,color:T.ink,marginBottom:4}}>{openProposals[0].purpose||"An open ask"}</div>
                    <div style={{fontSize:13,color:T.ink3,lineHeight:1.5}}>
                      {openProposals[0].askAmount!=null?<>{fmtFull(openProposals[0].askAmount)} · </>:null}
                      {PROPOSAL_STAGE_LABEL[openProposals[0].stage]||openProposals[0].stage}
                      {openProposals[0].expectedClose?<> · <span style={{fontWeight:700,color:T.greenText}}>An answer is expected {displayDateShort(openProposals[0].expectedClose,new Date())}</span></>:null}
                      {openProposals.length>1?<> · and {openProposals.length-1} more open {openProposals.length-1===1?"ask":"asks"}</>:null}
                    </div>
                  </div>
                  {/* FLOWS-6 (W-1109-Donors-41): Plan a follow-up is on Next step whatever it holds. */}
                  {!isReadOnly&&<button type="button" data-testid="dp-next-plan" onClick={()=>setPlanOpen(true)} style={{background:"none",border:"none",padding:0,color:T.greenText,fontSize:12.5,fontWeight:700,textDecoration:"underline",textUnderlineOffset:2,cursor:"pointer",fontFamily:"inherit"}}>Plan a follow-up</button>}
                </div>
              ):(
                <div data-testid="dp-next-empty" style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:10,padding:"16px 18px",display:"flex",gap:14,alignItems:"center",flexWrap:"wrap"}}>
                  <div style={{flex:"1 1 240px",fontSize:13.5,color:T.ink3,lineHeight:1.6}}>
                    {/* FIX-57: a sentence that needs a name waits for it ("Nothing is open for ." while the record loaded) */}
                    {String(donor.name||"").trim()?`Nothing is open for ${endOnName(callName)}`
                      :<span data-testid="dp-name-wait" aria-label="Loading" style={{display:"inline-block",width:"min(320px,80%)",height:12,borderRadius:6,background:T.bg2,verticalAlign:"middle"}}/>}
                  </div>
                  {!isReadOnly&&<button type="button" data-testid="dp-next-plan" onClick={()=>setPlanOpen(true)} style={{background:T.greenDk,color:T.onFill,border:"none",borderRadius:9,padding:"9px 14px",fontSize:13,fontWeight:700,cursor:"pointer",minHeight:40}}>Plan a follow-up</button>}
                </div>
              )}
            </div>;
  const railPledgeNode=pledges.some(p=>p.status==="open"&&Number(p.balance)>0)?<RailSection title="Open pledge" testid="dp-rail-pledge"><div style={{margin:"-2px -4px"}}>
          <OpenPledgeBanner pledges={pledges} donorName={donor.name} donorId={donor.id} isReadOnly={isReadOnly}
            onRecordPayment={(pl,next)=>{setDpTab("giving");setAddGiftOpen(true);
              // PROFILE-3: "gifts" stopped being a tab in PROFILE-2, so this blanked the main column. Giving, with the form in view.
              setTimeout(()=>{const f=document.querySelector("[data-testid=dp-add-gift-form]");if(f&&f.scrollIntoView)f.scrollIntoView({block:"center"});},150);setAddGiftForm(f=>({...f,pledgeId:pl.id,amount:String(next?next.amount:pl.balance)}));}}/>
        </div></RailSection>:null;
  // PROFILE-3 · NOTHING LOGGED YET: no gift, pledge, conversation, email, note,
  // task, file or meeting. The main column is one quiet start card, and the
  // "Nothing due" line and the empty timeline are not drawn.
  const nothingLogged=!!rel&&!giftLoading&&!giftReadErr&&gifts.length===0&&giftsFull.length===0&&pledges.length===0
    &&Object.values(tlCounts).every(n=>!n)&&!(tasks||[]).length&&!(rel.upcoming||[]).length&&!rel.nextMeeting
    &&!((donor&&donor.honored_by)||[]).length;   // SAFE-2b: a gift given in their honor is on their timeline, so it isn't "Start their story"
  const nextMoveNode=<div className="dp2-nextmove"><ProfileNextMove donorId={donor.id} firstName={callName} isReadOnly={isReadOnly||!isTeam} quietNone={nothingLogged} onAfter={setAfterMove} onTask={()=>setPlanOpen(true)} onNote={()=>setConvoOpen(true)}
              aiOn={!!(org&&org.capabilities&&org.capabilities.ai)&&isTeam} onDraft={()=>{setSuggestOpen(true);getAI(donor,"nextmove",openForNextMove);}}/></div>;
  return { railNextNode, railPledgeNode, nothingLogged, nextMoveNode };
}
