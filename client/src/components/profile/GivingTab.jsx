// components/profile/GivingTab.jsx (PROFILE-3): part of the donor profile, cut from DonorProfile.jsx.
import { useState } from "react";
import { STAGES, STAGE_ACTION, Spin, T, alpha, activeMark, firstNameOf, fmtFull } from "../shared";
import { Figure } from "../Figure";
import { PROPOSAL_STAGE_LABEL, UndatedGiftDate, cap } from "./profileShared";
import { displayDate, displayDateShort } from "../../../../shared/displayDate";
import { tributeLine } from "../../../../shared/tributeWords.js";   // SAFE-2 item 2: the tribute on the gift row
import ConfirmAmount from "../gifts/ConfirmAmount";   // HONEST-16
import { ANON_ROW } from "../../../../shared/anonymousWords.js";   // SAFE-3 item 3: the gift row says Anonymous
import { Highlights, NextLine } from "../ProfileStatus";
import { SuggestedAskLine } from "../SuggestedAskLine";
import { ProposalQuickActions, ProposalsPanel } from "../MajorGifts";
import { AskButtons } from "../AskRail";
import { DESIGNATION_OPTS } from "../donorShared";
import { RecordLink } from "../RecordLink";
import { householdHref, tabHref } from "../../lib/appUrls";
import { MembershipPanel } from "../Memberships";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { VolunteerPanel } from "../VolunteerPanel";
import { FunderPanel } from "../FunderPanel";
import { ReceiptCell, YearEndPanel } from "./ReceiptsAndStatements";
import { ProfileMoreNumbers } from "../ProfileHeaderFigures";
import MetricBreakdownPanel from "../MetricBreakdownPanel";
import { censusById } from "../../../../shared/numberCensus.js";
import { openCheckSnap } from "../CheckSnap";
import { countLabel } from "../../../../shared/countWords.js";
import { showCustomValue } from "../../../../shared/customFieldShape";
import { thankState } from "../../../../shared/thankState.js";   // FLOWS-14, THANKS-1
import { MailTypeSwitches } from "../MailTypes";
import { pledgeMoneyWords } from "../../../../shared/pledgeWords.js";
import { pledgeCoverWords } from "../../../../shared/pledgeCover.js";   // PLEDGES-3: what a payment covers, before Save
import { EditedMarker } from "../RecordHistory";
import { stepAgainstProposals } from "../../../../shared/nextStepAgree.js";
import RefundDialog from "../gifts/RefundDialog";   // MONEY-4: Record a refund
import UndoRefundDialog from "../gifts/UndoRefundDialog";   // UNDO-1: Undo refund
import MarkNotThanked from "../gifts/MarkNotThanked";   // NUMBERS-11 item 1
import { displayOrgDateShort } from "../../lib/orgDay";
import { methodLabel } from "../../../../shared/giftMethods.js";   // GIFTS-3: one name per method, blank = Not set
import LeaveGuarded from "../inputs/LeaveGuarded";   // FORMS-1 item 1
import GiftForm from "../gifts/GiftForm";   // GIFTS-3: one gift form for New gift and Edit
import AMOUNT_READER from "../../../../shared/numbers/amount.js";   // MONEY-1: the one amount reader
import { emptyGiftForm, formFromGift } from "../../lib/giftForm";
import { lifetimeShareWords, sharePercent } from "../../../../shared/lifetimeShare.js";   // MOPUP-1: "under 1% of lifetime"
import PledgeSchedule, { emptySchedule, scheduleBody } from "../gifts/PledgeSchedule";   // GIFTS-1: one payment or installments
import { giftKindLabel, giftFrequencyLabel, ZERO_GIFT_LABEL } from "../../../../shared/giftWords.js";   // TRUTH-4: the $0 label
import OfflinePlans from "./OfflinePlans";   // PLEDGES-2: a recurring plan staff record by hand
import FieldMsg from "../inputs/FieldMsg";
import { useRequired } from "../../lib/required";   // NUMBERS-11 item 5
import { compareGifts } from "../../../../shared/giftOrder.js";
import ByYear from "./ByYear";   // HISTORY-1: giving by fiscal year   // FEEL-1: "Pledge payment", never "Pledge_payment"
import DateInput from "../inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import FundName from "../FundName";   // FLOWS-15 item 4
import AmountInput, { amountsOk } from "../inputs/AmountInput";   // FIX-70 item 4: the one money box
import { feeLine } from "../../../../shared/giftFooting.js";   // FIX-90 item 4
import { isPortfolioUser } from "../../lib/portfolioRoutes.js";   // FIX-253

// GIFTS-1: a pledge's schedule as the edit opens it, read from its installments.
const FREQ_IN={annual:"yearly"};
const pledgeSched=pl=>{const ins=pl.installments||[],first=String((ins[0]&&ins[0].dueDate)||pl.due_date||"").slice(0,10);
  return ins.length>1?{plan:"many",count:ins.length,frequency:FREQ_IN[pl.frequency]||pl.frequency||"monthly",firstDue:first}:emptySchedule(first);};

// UNDO-1: a refund is undone for 30 days, never one made to a card through Stripe (refundUndo.js says the same).
// NUMBERS-10 item 4: the listed rows the header does not count, by the server's reason (shared/numbers/giftHistoryHead.js REASONS; a scheduled gift has its own note below).
const NOT_COUNTED=[["refund","refund","refunds"],["refundedInFull","gift refunded in full","gifts refunded in full"],["unconfirmed","gift not confirmed","gifts not confirmed"],["scheduled","scheduled gift","scheduled gifts"],["credit","soft or matching credit","soft or matching credits"],["zero","$0 record","$0 records"]];
const notCountedWords=rows=>NOT_COUNTED.map(([k,one,many])=>{const n=rows.filter(g=>g.not_counted===k).length;return n?`${n} ${n===1?one:many}`:null;}).filter(Boolean).join(", ");
// MONEY-2 item 7: the row shows the server's rule (shared/numbers/refundUndoState.js, GET /donors/:id undo_refund).
// The old guess read the gift's stripe_payment_id, which the reader never carried, so a card refund offered Undo.
const undoRefundOpen=r=>!!(r&&r.undo_refund&&r.undo_refund.open);
// FIX-213: who a gift is soft-credited to, each with what the credit is worth now when that isn't the whole gift (server: creditKept.js).
const backCents=(gifts,id)=>-gifts.filter(x=>x.refund_of===id).reduce((n,x)=>n+Math.round(x.amount*100),0);   // what has been given back of a gift
const bankTook=(gifts,id)=>{const r=gifts.filter(x=>x.refund_of===id);return r.length>0&&r.every(x=>x.dispute_loss);};   // FIX-207: all of it in lost disputes, none of it a refund
const backWords=(g,gifts)=>{
  const c=backCents(gifts,g.id),bank=bankTook(gifts,g.id);
  if(!(c>0))return "";
  if(g.refunded_in_full)return bank?"Taken back by the bank":"Refunded in full";
  return `${bank?`The bank took back ${fmtFull(c/100)}`:`Refunded ${fmtFull(c/100)}`}, net ${fmtFull(Math.round(g.amount*100-c)/100)}`;
};
const creditedWords=(g,gifts)=>{
  const part=g.softCreditTo.some(x=>AMOUNT_READER.centsOf(x.amount)!==AMOUNT_READER.centsOf(g.amount))&&!g.refunded_in_full;
  const names=g.softCreditTo.map(x=>x.name+(part?`, ${fmtFull(x.amount)}`:"")).join(part?"; ":", ");
  return `Soft credit to ${names} ${g.refunded_in_full?bankTook(gifts,g.id)?"taken off by the lost dispute":"taken off by the refund":"(recognition, not in their Lifetime)"}`;
};
// Under the credit's amount in Edit gift: the box holds what she typed, this says what shows while part of the gift is refunded.
const creditNowWords=(g,gifts,f)=>{
  const was=f.extrasWas||{},back=backCents(gifts,g.id);
  const now=back>0&&was.sc&&f.sc&&f.sc.id===was.sc.id&&f.scAmount===was.scAmount?(g.softCreditTo||[]).find(x=>x.donorId===f.sc.id):null;
  if(!now||AMOUNT_READER.centsOf(now.amount)>=AMOUNT_READER.centsOf(was.scAmount))return "";
  const gone=bankTook(gifts,g.id)?"taken back by the bank":"refunded";
  return now.amount>0?`Shows as ${fmtFull(now.amount)} while ${fmtFull(back/100)} of this gift is ${gone}.`:bankTook(gifts,g.id)?"Not shown while the bank has all of this gift.":"Not shown while this gift is refunded in full.";
};
function GivingTab({setGiftErr,rc,acceptSuggestion,addAsk,addGift,addGiftForm,addGiftOpen,addPgOpen,addPlannedGift,addPledge,addPledgeOpen,addToPipeline,askAmt,askName,askOpen,campaigns,closeAsk,deleteGift,deletePlannedGift,deletePledge,dismissSuggestion,dismissedSug,donor,downloadReceiptPdf,dpItems,dpTab,exportGiftsCSV,figs,fundAffinity,fundLoading,giftCfDefs,giftCfEditStr,giftCountReal,giftEditForm,giftEditId,giftErr,giftLoading,giftMoreOpen,giftPeopleQ,giftReadErr,giftSaving,gifts,giftsFull,hasDesignation,household,isAdmin,isReadOnly,isTeam,loadGiftsFull,lockMajor,moveSuggestions,moves,onNavigate,onStageChange,openProposals,opps,pgForm,pgOpen,pgSaving,pipelineAdded,plannedGifts,pledgeEdit,pledgeForm,pledgeResendBusyId,pledgeResentIds,pledgeSaving,pledges,propData,proposalsKnown,receiptBusyId,receiptForGift,receiptsEnabled,recurResendBusy,recurResendSent,recurringSub,refundRows,reloadProps,resendPledgeReminder,resendRecurringLink,saveGiftEdit,savePledgeEdit,sc,scores,sendReceipt,sendYearEndStatement,seqId,seqLoading,seqOpen,seqToast,sequences,setAddGiftForm,setAddGiftOpen,setAddPgOpen,setAddPledgeOpen,setAskAmt,setAskName,setAskOpen,setDpTab,setGiftEditForm,setGiftEditId,setGiftLoading,setGiftMoreOpen,setHhModalOpen,setPgForm,setPgOpen,setPledgeEdit,setPledgeForm,setPledgeStatus,setRelatedOpen,setSeqId,setSeqLoading,setSeqOpen,setSeqToast,setShowYearEnd,setYearDrill,setYearEndYear,showYearEnd,softCredit,status,toggleDesignation,yearDrill,yearEndBusy,yearEndErr,yearEndYear}){
  const [refunding,setRefunding]=useState(null);   // MONEY-4: { gift, leftCents } while Record a refund is open
  const [unrefunding,setUnrefunding]=useState(null);   // UNDO-1: the refund row while Undo refund is open
  const pledgeReq=useRequired();   // NUMBERS-11 item 5: a pledge saved with no amount said nothing
  // GIFTS-3: the Edit is the one gift form; it opens with the gift's attribution
  // and its soft credit, tribute and match, so a save changes only what she changed.
  const [giftEditErr,setGiftEditErr]=useState("");
  const [giftEditMore,setGiftEditMore]=useState(false);
  const openGiftEdit=g=>{
    setGiftEditErr("");setGiftEditMore(false);setGiftEditId(g.id);
    setGiftEditForm(formFromGift(g,{customFields:Object.fromEntries(giftCfDefs.map(d=>[d.key,giftCfEditStr(d,(g.custom_fields||{})[d.key])]))}));
    apiFetch(`/gifts/${g.id}/extras`).then(x=>{
      const [sc,...others]=(x&&x.softCredits)||[],t=x&&x.tribute,m=x&&x.match;
      const tn=x&&x.tributeNotice&&x.tributeNotice.status!=="sent"?x.tributeNotice:null;   // SAFE-2 item 2: who to tell opens with the gift
      const had={scRow:sc?sc.id:null,scOthers:others,sc:sc?{id:sc.donorId,name:sc.name}:null,scAmount:sc&&sc.amount?String(sc.amount):"",tribType:t?t.type:"",trib:t?{id:t.donorId||null,name:t.name,nameOnly:!t.donorId}:null,
        tribNotify:t&&tn?tn.notify_name||"":"",tribNotifyEmail:t&&tn?tn.notify_email||"":"",
        match:m&&m.employerId?{id:m.employerId,name:m.employerName||"The employer"}:null,matchAmount:m&&m.expected?String(m.expected):""};
      setGiftEditForm(p=>({...p,...had,extrasWas:had}));
    }).catch(()=>{});
  };
  // GIFTS-3 item 5: Cancel means gone. Closing the form any other way (another tab, another person) keeps the draft.
  const cancelAddGift=()=>{setAddGiftOpen(false);setAddGiftForm(emptyGiftForm());setGiftErr&&setGiftErr("");setGiftMoreOpen(false);};
  return <>
          {/* ── PROFILE-2 · GIVING: the ask, then gifts and pledges, Funds, and
              Asks & pipeline, one tab. */}
          {dpTab==="giving"&&<div className="dp2-cream" data-testid="dp-tab-giving-ask" style={{padding:"24px var(--dp-gutter,40px) 0",display:"flex",flexDirection:"column",gap:16}}>
            {/* THE ASK — one card: the stage bar, the open ask, the suggested
                next ask with Why?, Mark won and Update. Everything else the old
                section held is on the Asks & pipeline tab. */}
            {(()=>{
              const cur=openProposals[0]||null;
              const curStage=donor.stage||"cultivate";
              return <section data-testid="dp-ask-card" style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:14,padding:"16px 18px",display:"flex",flexDirection:"column",gap:12}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",gap:12}}>
                  <div style={{fontSize:10,fontWeight:800,color:T.ink3}}>The ask</div>
                  <button type="button" data-testid="dp-ask-open-tab" onClick={()=>setDpTab("giving")} style={{background:"none",border:"none",padding:0,color:T.greenText,fontSize:12.5,fontWeight:700,textDecoration:"underline",cursor:"pointer",fontFamily:"inherit"}}>Open Asks &amp; pipeline</button>
                </div>
                <div role="radiogroup" aria-label="Stage" data-testid="dp-stage-bar" style={{display:"grid",gridTemplateColumns:`repeat(${STAGES.length},minmax(0,1fr))`,gap:3}}>
                  {STAGES.map(st=>{
                    const on=curStage===st.id;
                    return <button key={st.id} type="button" role="radio" aria-checked={on} data-stage={st.id} disabled={isReadOnly||!isTeam}
                      onClick={()=>{ if(!on) onStageChange(donor.id,st.id); }}
                      style={{background:on?T.greenDk:T.bg,color:on?T.onFill:T.ink3,border:"1px solid "+(on?T.greenLine:T.bg3),borderRadius:6,padding:"7px 4px",fontSize:11.5,fontWeight:on?700:500,cursor:isReadOnly?"not-allowed":"pointer",fontFamily:"inherit",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{st.label}</button>;
                  })}
                </div>
                {cur?<div data-testid="dp-ask-open" style={{fontSize:13.5,color:T.ink,lineHeight:1.5}}>
                  <strong><Figure variant="cell" kind="money" value={Number(cur.askAmount)||0} label="The open ask" source={{key:"donor-open-ask",params:{donor:donor.id}}}/></strong>{cur.purpose?<> for {cur.purpose}</>:null}
                  <span style={{color:T.ink3}}> · {PROPOSAL_STAGE_LABEL[cur.stage]||cur.stage}{cur.createdAt?`, opened ${displayOrgDateShort(cur.createdAt,new Date())}`:""}</span>
                  {openProposals.length>1&&<span style={{color:T.ink3}}> · and {openProposals.length-1} more</span>}
                </div>:<div data-testid="dp-ask-none" style={{fontSize:13,color:T.ink3}}>No open ask.</div>}
                <NextLine status={status}/>
                {scores&&scores.suggestedAsk&&!(status&&status.next&&status.next.ask)&&<SuggestedAskLine ask={scores.suggestedAsk} style={{margin:0}}/>}
                {cur&&<ProposalQuickActions proposal={cur} data={propData} reload={reloadProps} donorId={donor.id} donorName={donor.name} isReadOnly={isReadOnly||!isTeam}/>}
              </section>;
            })()}
            <Highlights status={status}/>
            {/* ASK-3: Why and What, scoped to this person (moved from above the tabs). */}
            <div data-testid="dp-ask">
              <AskButtons scope={{donor:{id:donor.id,name:donor.name}}} isReadOnly={isReadOnly} testid="donor-ask"/>
            </div>
            {/* ABOUT — one card, two by two: Household, Planned giving,
                Membership and Sequence, each with its value and one link. */}
            {(()=>{
              const noSequences=isPortfolioUser();   // FIX-253: closed to somebody who sees only their own people, so no cell for it
              const cell={minWidth:0,display:"flex",flexDirection:"column",gap:6,padding:"12px 14px"};
              const head={fontSize:10,fontWeight:800,color:T.ink3};
              const link={background:"none",border:"none",padding:0,color:T.greenText,fontSize:12.5,fontWeight:700,textDecoration:"underline",cursor:"pointer",fontFamily:"inherit",alignSelf:"flex-start"};
              // MONEY-5 item 3: what is on file is the planned gifts themselves, then the marks (plannedOnFile.js's rule).
              const pgLines=[...(plannedGifts||[]).map(pg=>pg.words).filter(Boolean),...DESIGNATION_OPTS.filter(([k])=>hasDesignation(k)).map(([,l])=>l)];
              const anyPg=pgLines.length>0, anyMark=DESIGNATION_OPTS.some(([k])=>hasDesignation(k));
              return <section data-testid="dp-about" style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:14,overflow:"hidden"}}>
                <div style={{padding:"12px 14px 0",fontSize:10,fontWeight:800,color:T.ink3}}>{String(donor.name||"").trim()?`About ${firstNameOf(donor.name)||donor.name}`:"About"}</div>
                <div className="dp-about-grid" style={{display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))"}}>
                  <div data-testid="dp-household" style={cell}>
                    <span style={head}>Household</span>
                    {household
                      ?<RecordLink to={householdHref(household.id)} data-record-link="household" style={{fontSize:13,color:T.ink,fontWeight:700,textDecoration:"underline dotted"}}>{household.name}</RecordLink>
                      :<span style={{fontSize:13,color:T.ink3}}>Not in a household</span>}
                    {household
                      ?<button type="button" data-testid="dp-household-see" style={link} onClick={()=>setRelatedOpen(true)}>See who's in it</button>
                      :!isReadOnly&&<button type="button" data-testid="dp-household-add" style={link} onClick={()=>setHhModalOpen(true)}>Add</button>}
                  </div>
                  <div data-testid="dp-planned-giving" style={{...cell,borderLeft:"1px solid "+T.bg3}}>
                    <span style={head}>Planned giving</span>
                    <span data-testid="dp-planned-giving-words" style={{fontSize:13,color:anyPg?T.ink:T.ink3}}>{anyPg?pgLines.join("; "):"Nothing noted"}</span>
                    {!isReadOnly&&!pgOpen&&<button type="button" data-testid="dp-planned-giving-add" style={link} onClick={()=>setPgOpen(true)}>{anyMark?"Change":"Add"}</button>}
                    {pgOpen&&<div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
                      {DESIGNATION_OPTS.map(([k,label])=>{const on=hasDesignation(k);return(
                        <button key={k} onClick={()=>!isReadOnly&&toggleDesignation(k)} disabled={isReadOnly}
                          aria-pressed={on} data-designation={k} data-on={on?"1":"0"}
                          style={{background:"transparent",color:T.ink3,border:"1px solid "+T.bg3,borderRadius:7,padding:"4px 10px",fontSize:11,fontWeight:700,cursor:isReadOnly?"not-allowed":"pointer",...activeMark(on,"bottom")}}>
                          {on?"✓ ":""}{label}
                        </button>);})}
                      <button type="button" style={link} onClick={()=>setPgOpen(false)}>Done</button>
                    </div>}
                  </div>
                  <div id="membership" data-testid="dp-membership-cell" style={{...cell,...(noSequences?{gridColumn:"1 / -1"}:null),borderTop:"1px solid "+T.bg3}}>
                    <span style={head}>Membership</span>
                    <MembershipPanel donor={donor} isReadOnly={isReadOnly} bare/>
                  </div>
                  {!noSequences&&<div data-testid="dp-sequences" style={{...cell,borderTop:"1px solid "+T.bg3,borderLeft:"1px solid "+T.bg3}}>
                    <span style={head}>Sequence</span>
                    {seqToast?<span style={{fontSize:13,color:T.ink}}>{seqToast}</span>:<span style={{fontSize:13,color:T.ink3}}>{sequences===false?"The sequences didn't load. Reload the page to see them.":!sequences?"Loading sequences…":sequences.length?"Not enrolled from here yet":"No sequences running"}</span>}
                    {isTeam&&!isReadOnly&&sequences?.length>0&&!seqOpen&&<button type="button" data-testid="dp-sequence-enroll" style={link} onClick={()=>{setSeqOpen(true);setSeqId("");}}>Enroll</button>}
                    {seqOpen&&<div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center"}}>
                      <select aria-label="Sequence" value={seqId} onChange={e=>setSeqId(e.target.value)} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"6px 10px",color:T.ink,fontSize:12,outline:"none",cursor:"pointer",flex:1,minWidth:0}}>
                        <option value="">Select sequence…</option>
                        {(sequences||[]).map(sq=><option key={sq.id} value={sq.id}>{sq.name}</option>)}
                      </select>
                      <button disabled={!seqId||seqLoading} onClick={async()=>{
                        if(!seqId)return;setSeqLoading(true);
                        try{
                          await apiFetch(`/sequences/${seqId}/enroll`,{method:"POST",body:JSON.stringify({donorId:donor.id})});
                          const seqName=sequences.find(sq=>sq.id===seqId)?.name||"sequence";
                          setSeqToast(`Enrolled in "${seqName}"`);
                          setSeqOpen(false);setSeqId("");
                        }catch(e){alert(errorMessage(e, "Could not enroll"));}
                        setSeqLoading(false);
                      }} style={{background:seqId?T.greenDk:T.bg3,border:"none",borderRadius:8,padding:"6px 12px",color:seqId?T.onFill:T.ink3,fontSize:12,fontWeight:700,cursor:seqId?"pointer":"not-allowed"}}>
                        {seqLoading?"…":"Enroll"}
                      </button>
                      <button onClick={()=>{setSeqOpen(false);setSeqId("");}} aria-label="Cancel" style={{background:"transparent",border:"none",padding:"6px 8px",color:T.ink3,fontSize:12,cursor:"pointer"}}>✕</button>
                    </div>}
                  </div>}
                </div>
              </section>;
            })()}
            {/* VOL-3: a volunteer's record is on their Volunteer tab; hours without the role still show here. */}
            {!(donor.personTypes||[]).includes("volunteer")&&<VolunteerPanel donor={donor} isReadOnly={isReadOnly}/>}
            {/* Matching-gift flag — from a curated static list (matchingGifts.js
                on the backend), not a live vendor feed; source/last-verified
                is surfaced on hover so this reads as informed, not magic. */}
            {donor.matchingGift&&(
              <div title={`${donor.matchingGift.sourceNote} List curated ${donor.matchingGift.lastVerified}.`}
                style={{background:T.wash,border:"1px solid "+T.greenLine,borderRadius:12,padding:"10px 14px",fontSize:12,color:T.ink,display:"flex",alignItems:"flex-start",gap:8}}>
                <div>
                  <div><strong>{donor.matchingGift.companyName}</strong> matches employee gifts {donor.matchingGift.ratio}. Ask {donor.name.split(" ")[0]} to submit a match request.</div>
                  <div style={{fontSize:10,color:T.ink3,marginTop:2}}>Curated list, not a live feed. Verify current terms before outreach.</div>
                </div>
              </div>
            )}

            {/* BUILD-100 Part 7 — A FUNDER IS AN ORGANISATION ON FILE, so its
                type, its EIN, its grants and every document signed with it
                live on its own record rather than a second one. */}
            {donor.kind==="organisation"&&<FunderPanel donorId={donor.id} isReadOnly={isReadOnly} isTeam={isTeam}
              onOpenGrant={onNavigate?(id=>onNavigate("grants",{grantId:id})):undefined}/>}

          </div>}


          {/* Gifts & Pledges tab */}
          {dpTab==="giving"&&<div className="dp3-gutter" style={{padding:"24px var(--dp-gutter,40px)",display:"flex",flexDirection:"column",gap:16}}>
            {/* POLISH-3 — the numbers that left the header head the Gifts tab:
                Average, First / Largest, Last met and Last email. */}
            {(figs||donor.figures)&&<ProfileMoreNumbers figures={figs||donor.figures} glance={status&&status.glance}/>}
            {/* PROFILE-1 (header) — Giving by year heads the Gifts tab. */}
          <div>
          {/* FIX-15 Part 4 — no gifts: one line with its add button, like the
              other empty sections (FIX-14 Part 3), instead of an empty chart. */}
          {!giftLoading&&!giftReadErr&&!(giftsFull.length||gifts.length)
          ?<div data-testid="dp-giving-by-year" data-empty="1" style={{padding:"4px 2px",display:"flex",alignItems:"center",gap:8}}>
            <span style={{fontSize:10,fontWeight:800,color:T.ink3}}>Giving by year</span>
            <span style={{fontSize:12,color:T.ink3,fontStyle:"italic"}}>No gifts yet</span>
            {!isReadOnly&&<button data-testid="dp-giving-by-year-add" onClick={()=>setAddGiftOpen(true)}
              style={{marginLeft:"auto",background:"transparent",border:"1px solid "+T.bg3,borderRadius:7,padding:"3px 9px",color:T.greenText,fontSize:11,fontWeight:700,cursor:"pointer",fontFamily:"inherit"}}>+ Add a gift</button>}
          </div>
          :<div data-testid="dp-giving-by-year" style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:14,padding:"16px 18px"}}>
            {/* HISTORY-1 — By year: one row per fiscal year, the chart above it. */}
            <div style={{fontSize:10,fontWeight:700,color:T.ink3,marginBottom:12}}>By year</div>
            {giftLoading
              ?<div style={{height:80,display:"flex",alignItems:"center",justifyContent:"center",color:T.ink3,fontSize:12}}><Spin/></div>
              :<ByYear donor={donor} reloadKey={`${gifts.length}:${giftsFull.length}:${donor.total_giving}`}/>}
          </div>}
          </div>

            {yearDrill&&(
              <MetricBreakdownPanel open onClose={()=>setYearDrill(null)}
                title={`Giving in ${yearDrill}`}
                explanation={`Every gift ${donor.name} gave between 1 January and 31 December ${yearDrill}, as it is recorded on this record.`}
                source={{key:"gifts",params:{donor:donor.id,from:`${yearDrill}-01-01`,to:`${yearDrill}-12-31`}}}/>
            )}

            {/* BUILD-98 Part 1 — soft credit on OTHER people's gifts. Hard
                credit is their own money and stays the headline; "with soft
                credit" is a second figure, labelled, with the gifts it comes
                from listed so the number can be checked. */}
            {softCredit?.giftSoftCredits?.length>0&&(
              <div data-testid="soft-credit-panel" style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"14px 16px",display:"flex",flexDirection:"column",gap:10}}>
                <span style={{fontSize:10,fontWeight:800,color:T.ink3}}>Soft credit</span>
                <div style={{display:"flex",gap:18,flexWrap:"wrap"}}>
                  {[["Their own giving",softCredit.ownGiving??softCredit.hardCredit,T.ink,censusById("profile.creditHard")],
                    ["With soft credit",softCredit.hardPlusGiftSoft,T.brassText,censusById("profile.creditWithSoft")]].map(([l,v,c,e])=>(
                    <div key={l} data-testid={e.testid} title={e.sentence} aria-label={e.sentence} tabIndex={0}>
                      <div style={{fontSize:10,color:T.ink3}}>{l}</div>
                      <div style={{fontSize:16,fontWeight:800,color:c}}>{fmtFull(v||0)}</div>
                    </div>))}
                </div>
                {/* FIX-7 Part 1 — what they RAISED, said the way a fundraiser
                    would say it. A soft credit is not a gift from this person:
                    it leaves their lifetime total, their last gift, their
                    drift and their LYBUNT standing exactly where they were. */}
                {softCredit.raisedFor?.length>0&&(
                  <div data-testid="raised-for" style={{display:"flex",flexDirection:"column",gap:3}}>
                    {softCredit.raisedFor.map(rf=>(
                      <div key={rf.pageId} style={{fontSize:13,color:T.ink,fontWeight:700}}>
                        Raised {fmtFull((rf.amountCents||0)/100)} for {rf.pageTitle}
                        <span style={{fontWeight:400,color:T.ink3}}> · {rf.giftCount} {rf.giftCount===1?"gift":"gifts"}</span>
                      </div>))}
                    <div style={{fontSize:11.5,color:T.ink3,lineHeight:1.5}}>{softCredit.raisedForSentence}</div>
                  </div>)}
                                <div style={{display:"flex",flexDirection:"column",gap:4}}>
                  {softCredit.giftSoftCredits.slice(0,8).map(sc=>(
                    <div key={sc.id} style={{display:"flex",gap:8,fontSize:12,color:T.ink}}>
                      <span style={{fontWeight:700}}>{sc.giverName||"Somebody else's gift"}</span>
                      <span style={{color:T.ink3}}>{displayDate(sc.date)}</span>
                      <span style={{marginLeft:"auto"}}>{fmtFull(sc.amount)}</span>
                    </div>))}
                </div>
              </div>
            )}

            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between"}}>
              <div>
                <div style={{fontSize:14,fontWeight:800,color:T.ink}}>Gift History</div>
                <div style={{fontSize:12,color:T.ink3,marginTop:2}}>
                  {/* NUMBERS-10 item 4 (W-1127-Finance-01): the count and the total are the rows listed below, by each row's server flag (shared/numbers/giftHistoryHead.js) */}
                  Total: <strong data-testid="dp-gifts-total" style={{color:T.greenText}}>{fmtFull(giftsFull.filter(g=>g.in_total).reduce((s,g)=>s+Math.round(g.amount*100),0)/100)}</strong> · <span data-testid="dp-gifts-count">{giftCountReal} {giftCountReal===1?"gift":"gifts"}</span> all time{/* NUMBERS-11 item 4: the period beside the count, as "gave 51 times this fiscal year" says its own */}
                  {giftsFull.length!==giftCountReal&&<span data-testid="dp-gifts-not-counted"> · {giftsFull.length} rows listed: {notCountedWords(giftsFull)}, not in the count</span>}
                  {/* TRUTH-6: a scheduled gift (dated after today) is listed, and in no total until its date. */}
                  {giftsFull.some(g=>g.scheduled)&&<span data-testid="dp-gifts-scheduled-note"> · {giftsFull.filter(g=>g.scheduled).length} scheduled, not counted until {giftsFull.filter(g=>g.scheduled).length===1?"its":"their"} date</span>}
                  {refundRows.length>0&&<span data-testid="dp-gifts-refunds"> · {(figs&&figs.average&&figs.average.refundWords)||`${fmtFull(-refundRows.reduce((s,g)=>s+g.amount,0))} returned`}, taken off</span>}{/* DEFINE-1: refunds.js words (money returned on gifts refunded), never a count of refund rows */}
                  {/* NUMBERS-2: the imported total is its own figure, with its source and the last day it covers. */}
                  {figs&&figs.imported&&(
                    <span className="dp-unitemized-note"> · lifetime {fmtFull(figs.lifetime&&figs.lifetime.value!=null?figs.lifetime.value:donor.total)} {figs.imported.words.replace(/^Includes/,"includes")}, from {figs.imported.source}; gifts below dated on or before then are inside it</span>
                  )}
                </div>
              </div>
              <div style={{display:"flex",gap:8,alignItems:"center"}}>
                <button onClick={exportGiftsCSV} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"6px 12px",color:T.ink3,fontSize:12,cursor:"pointer"}}>↓ CSV</button>
                {receiptsEnabled===true&&(
                  <button onClick={()=>setShowYearEnd(v=>!v)} disabled={isReadOnly} aria-pressed={showYearEnd} title={isReadOnly?"Reactivate your subscription to make changes.":undefined}
                    style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"6px 12px",color:T.ink3,fontSize:12,fontWeight:600,cursor:isReadOnly?"not-allowed":"pointer",opacity:isReadOnly?0.45:1,...activeMark(showYearEnd,"bottom")}}>
                    Year-end statement
                  </button>
                )}
                {!isReadOnly&&<button type="button" data-testid="dp-snap-check" onClick={()=>openCheckSnap({donor:{id:donor.id,name:donor.name},camera:true})} style={{background:T.white,border:"1px solid "+T.ink,borderRadius:8,padding:"6px 12px",color:T.ink,fontSize:12,fontWeight:700,cursor:"pointer"}}>Snap a check</button>}
                <button onClick={()=>setAddGiftOpen(true)} disabled={isReadOnly} title={isReadOnly?"Reactivate your subscription to make changes.":undefined} style={{background:T.greenDk,border:"none",borderRadius:8,padding:"7px 12px",color:T.onFill,fontSize:12,fontWeight:700,cursor:isReadOnly?"not-allowed":"pointer",opacity:isReadOnly?0.45:1}}>+ Add Gift</button>
              </div>
            </div>

            {receiptsEnabled===false&&isAdmin&&(
              <div style={{background:T.gold100,border:"1px solid "+T.gold300,borderRadius:10,padding:"10px 14px",fontSize:12,color:T.brassText}}>
                Tax receipts aren't set up yet. Add your organization's legal info in Settings to send IRS-compliant receipts for gifts of $250+.
              </div>
            )}

            {showYearEnd&&receiptsEnabled===true&&<YearEndPanel rc={rc} donor={donor} household={household} isReadOnly={isReadOnly}/>}

            {/* PLEDGES-2: a recurring plan staff record for an offline commitment, labelled apart from a card plan */}
            <OfflinePlans donorId={donor.id} isReadOnly={isReadOnly} giftsFull={giftsFull}/>
            {/* Recurring gift health — failed-payment recovery status */}
            {recurringSub&&(()=>{
              const RS_META={
                active:      {label:"Active",         color:T.greenText},
                past_due:    {label:"Payment failed",  color:T.terraText},
                recovering:  {label:"Recovering",      color:T.brassText},
                recovered:   {label:"Card fixed",      color:T.greenText},
                canceled:    {label:"Canceled",        color:T.ink3},
                incomplete:  {label:"Card declined, never started", color:T.brassText},   // MONEY-3 item 1
                incomplete_expired:{label:"Declined, then gave", color:T.ink3},
              };
              const meta=RS_META[recurringSub.status]||{label:recurringSub.status,color:T.ink3};
              const atRisk=["past_due","recovering"].includes(recurringSub.status);
              return(
                <div id={`plan-${recurringSub.id}`} style={{background:T.white,border:"1px solid "+T.bg3,borderLeft:"3px solid "+meta.color,borderRadius:10,padding:"10px 14px",display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}>
                  <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
                    <span style={{background:T.white,color:T.ink,border:"1px solid "+meta.color,borderRadius:99,padding:"3px 10px",fontSize:11,fontWeight:800}}>{meta.label}</span>
                    <span style={{fontSize:12,color:T.ink3}}>
                      Card on file · Stripe · Recurring gift{recurringSub.amount!=null?` · ${fmtFull(recurringSub.amount)}/${recurringSub.interval==="year"?"yr":"mo"}`:""}
                      {atRisk&&recurringSub.failure_count>0&&` · ${countLabel(recurringSub.failure_count, "failed attempt")}`}
                      {recurringSub.removedLine&&<span data-testid="dp-plan-removed"> · {recurringSub.removedLine}</span>}
                    </span>
                    {/* GIFTS-2: the plan links to every plan, so Recurring giving is found from a person too. */}
                    <RecordLink to={tabHref("fundraising",{frSection:"recurring"})} data-testid="dp-plan-recurring-link"
                      style={{fontSize:12,color:T.greenText,fontWeight:700}}>All recurring giving</RecordLink>
                  </div>
                  {atRisk&&(
                    <button onClick={resendRecurringLink} disabled={isReadOnly||recurResendBusy||recurResendSent}
                      title={isReadOnly?"Reactivate your subscription to make changes.":undefined}
                      style={{background:meta.color,border:"none",borderRadius:8,padding:"6px 12px",color:T.onFill,fontSize:12,fontWeight:700,cursor:(isReadOnly||recurResendBusy||recurResendSent)?"not-allowed":"pointer",opacity:(isReadOnly||recurResendBusy||recurResendSent)?0.5:1,whiteSpace:"nowrap"}}>
                      {recurResendSent?"Sent ✓":recurResendBusy?"Sending…":"Send card-update link"}
                    </button>
                  )}
                </div>
              );
            })()}

            {/* GIFTS-3 item 1: the one gift form (gifts/GiftForm.jsx), the same component as a gift's Edit.
                QUICKADD-1: it comes into view when it opens ("Save and record a gift" lands here). */}
            {addGiftOpen&&<GiftForm mode="create" form={addGiftForm} setForm={setAddGiftForm} pledges={pledges} pledgeCoverWords={pledgeCoverWords}
              saving={giftSaving} error={giftErr} onEdit={()=>setGiftErr&&setGiftErr("")} onSave={addGift} onCancel={cancelAddGift} moreOpen={giftMoreOpen} setMoreOpen={setGiftMoreOpen}/>}

            <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,overflowX:"auto",overflowY:"hidden",containerType:"inline-size"}}>
              {giftLoading?<div style={{padding:24,textAlign:"center",color:T.ink3,fontSize:12}}><Spin/></div>:giftReadErr?(
                <div data-testid="dp-gifts-error" style={{padding:"28px 24px",textAlign:"center",fontSize:13,color:T.ink2,lineHeight:1.6}}>
                  Steward could not load the gifts on this record{". "}
                  <button type="button" onClick={()=>{setGiftLoading(true);loadGiftsFull();}} style={{background:"none",border:"none",padding:0,color:T.greenText,fontWeight:600,textDecoration:"underline",cursor:"pointer",fontFamily:"inherit",fontSize:13}}>Try again</button>
                </div>
              ):giftsFull.length===0?(
                <div style={{display:"flex",flexDirection:"column",alignItems:"center",padding:"40px 24px",textAlign:"center",gap:0}}>
                  <div style={{marginBottom:16,color:T.greenText,opacity:0.7}}>
                    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                    </svg>
                  </div>
                  <div style={{fontFamily:"var(--font-serif)",fontSize:20,fontWeight:400,color:T.ink,letterSpacing:"-0.01em",marginBottom:8}}>No gifts recorded yet.</div>
                  <div style={{fontSize:13,color:T.ink3,maxWidth:260,lineHeight:1.65,marginBottom:20}}>Log your first gift to start tracking acknowledgments and giving history.</div>
                  <button onClick={()=>setAddGiftOpen(true)} disabled={isReadOnly} title={isReadOnly?"Reactivate your subscription to make changes.":undefined}
                    style={{background:T.greenDk,color:T.onFill,border:"none",borderRadius:10,padding:"10px 22px",fontSize:13,fontWeight:600,cursor:isReadOnly?"not-allowed":"pointer",opacity:isReadOnly?0.45:1,fontFamily:"var(--font-sans)"}}>
                    Record a gift →
                  </button>
                </div>
              ):(
                <><style>{`.dp-gift-acts{position:sticky;right:0;background:${T.white}}@container (max-width:760px){.dp-gift-acts{padding:6px 4px!important}.dp-gift-acts>*{display:block;max-width:110px!important;text-align:left}}`}</style>{/* FIX-269: Edit, Delete and Refund stay in reach at every width */}
                <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                  <thead>
                    <tr style={{background:T.bg2}}>
                      {["Date","Amount","Type","How often","Method","Thanked","Receipt","Note",""].map(h=><th key={h} style={{padding:"8px 12px",textAlign:"left",fontWeight:700,color:T.ink3,fontSize:10,borderBottom:"1px solid "+T.bg3}}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {[...giftsFull].sort(compareGifts).map(g=>(   /* POLISH-6: date, then entered, newest first */
                      <tr key={g.id} id={`gift-${g.id}`} data-ph-mask="" style={{borderBottom:"1px solid "+T.bg3}}>
                        {giftEditId===g.id?(
                          <td colSpan={9} style={{padding:"10px 12px"}}>{/* FIX-130: as wide as the card you see, not as the table, which can be wider and slides */}
                            <div style={{position:"sticky",left:12,width:"calc(100cqw - 24px)"}}><GiftForm mode="edit" creditNow={creditNowWords(g,giftsFull,giftEditForm)} form={giftEditForm} setForm={setGiftEditForm} giftCfDefs={giftCfDefs} saving={giftSaving} error={giftEditErr} onEdit={()=>setGiftEditErr("")}
                              onSave={()=>saveGiftEdit(g.id,setGiftEditErr)} onCancel={()=>setGiftEditId(null)} moreOpen={giftEditMore} setMoreOpen={setGiftEditMore}/></div>
                          </td>
                        ):(
                          <>
                            <td style={{padding:"9px 12px",color:T.ink3,whiteSpace:"nowrap"}}>{g.date?displayDate(g.date):<UndatedGiftDate giftId={g.id} readOnly={isReadOnly} onSaved={loadGiftsFull}/>}</td>
                            <td style={{padding:"9px 12px",fontWeight:700,color:T.greenText,whiteSpace:"nowrap"}}>{Number(g.amount)===0?<span data-testid="gift-zero-label" style={{fontWeight:600,color:T.ink3}}>{ZERO_GIFT_LABEL}</span>:fmtFull(g.amount)}
                              {/* TRUTH-6: dated after today, so not in Lifetime, Last gift or any total until then. */}
                              {g.scheduled&&<div data-testid="dp-gift-scheduled" title="Dated after today: it counts in Lifetime, Last gift and the year's totals on its date, not before." style={{fontSize:11,fontWeight:600,color:T.ink3}}>{g.scheduled_label||"Scheduled"}, not counted yet</div>}
                              {g.unconfirmed&&<ConfirmAmount giftId={g.id} isReadOnly={isReadOnly} onDone={()=>loadGiftsFull({money:true})}/>}
                              {/* FUNDRAISING-2: a gift for an event names it. */}
                              {g.event_name&&<div data-testid="dp-gift-event" style={{fontSize:11,fontWeight:400,color:T.ink3}}>{g.event_name}</div>}
                              {(g.fund_lines||[]).length>(g.refund_of?0:1)&&<div data-testid="dp-gift-fund-lines" style={{fontSize:11,fontWeight:400,color:T.ink3}}>{g.refund_of?"Comes off":"Split"}: {/* FIX-227 */}{g.fund_lines.map(l=>`${fmtFull(Math.abs(Number(l.amount)))} ${l.fundName||"a fund that is gone"}`).join(" · ")}</div>}
                              {g.anonymous&&<div data-testid="dp-gift-anonymous" style={{fontSize:11,fontWeight:600,color:T.ink3}}>{ANON_ROW}</div>}{/* SAFE-3 item 3 */}
                              {tributeLine(g.tribute_type,g.tribute_name)&&<div data-testid="dp-gift-tribute" style={{whiteSpace:"normal",maxWidth:150,fontSize:11,fontWeight:400,color:T.ink3}}>{tributeLine(g.tribute_type,g.tribute_name)}{g.tribute_tell?`. Tell: ${g.tribute_tell}`:""}</div>}{/* SAFE-2 item 2 */}
                              {(g.softCreditTo||[]).length>0&&<div data-testid="dp-gift-softcredit" style={{fontSize:11,fontWeight:400,color:T.ink3}}>{creditedWords(g,giftsFull)}</div>}
                              {/* MONEY-4: a refunded gift says so beside its amount; a refund row names the gift it refunds. */}
                              {backWords(g,giftsFull)&&<div data-testid="dp-gift-refunded" style={{fontSize:11,fontWeight:600,color:T.ink3}}>{backWords(g,giftsFull)}</div>}
                              {g.refund_of&&<div data-testid="dp-gift-refund-of" style={{fontSize:11,fontWeight:400,color:T.ink3}}>{g.dispute_loss?"Dispute lost: the bank took this back":"Refund"}{(()=>{const o=giftsFull.find(x=>x.id===g.refund_of);return o?` ${g.dispute_loss?"from":"of"} the ${fmtFull(o.amount)} gift of ${o.date?displayDate(o.date):"no date"}`:"";})()}{g.refund_reason&&!g.dispute_loss?`: ${g.refund_reason}`:""}</div>}
                              {(()=>{const fl=feeLine({amountCents:g.cents,feeCents:Math.round(g.fee*100),feeSource:g.fee_source,online:!!g.stripe_payment_id&&!g.refund_of});return fl?<div data-testid="dp-gift-fee-net" style={{fontSize:11,fontWeight:400,color:T.ink3}}>{fl}</div>:null;})()}{/* FIX-90 item 4 */}
                              {/* MONEY-5 item 1: the Stripe charge behind the gift, to tie a payout to it without leaving the record */}
                              {g.stripe_payment_id&&!g.refund_of&&<div data-testid="dp-gift-stripe-payment" title="Stripe payment id" style={{fontSize:11,fontWeight:400,color:T.ink3,wordBreak:"break-all"}}>Stripe {g.stripe_payment_id}</div>}</td>
                            <td data-testid="dp-gift-kind" style={{padding:"9px 12px",color:T.ink3}}>{g.dispute_loss?"Dispute":<>{giftKindLabel(g.type)}</>}</td>
                            <td data-testid="dp-gift-frequency" style={{padding:"9px 12px",color:T.ink3}}>{giftFrequencyLabel(g)}</td>
                            <td data-testid="dp-gift-method" style={{padding:"9px 12px",color:T.ink3}}>{methodLabel(g.payment_method)}</td>
                            <td style={{padding:"9px 12px",textAlign:"center"}}>{/* FLOWS-14: shared/thankState.js, the lists' rule */}{g.amount<0?<span style={{color:T.ink3,fontSize:12}}>Not a gift</span>:thankState(g)?.key==="refunded"?<span data-testid="dp-gift-refunded-thanks" style={{color:T.ink3,fontSize:12}}>{thankState(g).words}</span>:thankState(g)?.key==="thanked"?<span style={{display:"inline-flex",flexDirection:"column",alignItems:"center",gap:2}}><span data-testid="dp-gift-thanked" style={{color:T.greenText,fontSize:13}}>✓</span>{/* NUMBERS-11 item 1 */}{!isReadOnly&&<MarkNotThanked giftId={g.id} onDone={()=>loadGiftsFull()}/>}</span>:<span data-testid="dp-gift-not-thanked" style={{color:T.ink3,fontSize:12}}>Not yet</span>}</td>
                            <td style={{padding:"9px 12px",whiteSpace:"nowrap"}}>
                              <ReceiptCell g={g} rc={rc} isReadOnly={isReadOnly}/>
                            </td>
                            <td style={{padding:"9px 12px",color:T.ink3,maxWidth:180,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}
                              title={[g.notes,...giftCfDefs.map(d=>{const v=(g.custom_fields||{})[d.key];return (v!==null&&v!==undefined&&v!=="")?`${d.label}: ${showCustomValue(d,v)}`:null;}).filter(Boolean)].filter(Boolean).join(" · ")}>
                              {[g.notes,...giftCfDefs.map(d=>{const v=(g.custom_fields||{})[d.key];return (v!==null&&v!==undefined&&v!=="")?`${d.label}: ${showCustomValue(d,v)}`:null;}).filter(Boolean)].filter(Boolean).join(" · ")}</td>
                            <td className="dp-gift-acts" style={{padding:"9px 12px",whiteSpace:"nowrap"}}>
                              {/* MONEY-4: a refund row is kept as written (append-only, like the ledger); a mistaken one is refunded back by its gift's own edit. */}
                              {!g.refund_of&&<button onClick={()=>openGiftEdit(g)} style={{background:"none",border:"none",color:T.ink3,fontSize:12,cursor:"pointer",padding:"2px 6px"}}>Edit</button>}
                              {!g.refund_of&&<button onClick={()=>deleteGift(g.id)} style={{background:"none",border:"none",color:T.terraText,fontSize:12,cursor:"pointer",padding:"2px 6px"}}>Delete</button>}
                              {g.refund_of&&g.undo_refund&&!g.undo_refund.open&&["stripe_refund","dispute"].includes(g.undo_refund.reason)&&<span data-testid="dp-gift-refund-stripe" style={{display:"block",maxWidth:260,whiteSpace:"normal",color:T.ink3,fontSize:12,lineHeight:1.4}}>{g.undo_refund.words}</span>}
                              {!isReadOnly&&g.refund_of&&undoRefundOpen(g)&&<button data-testid="dp-gift-undo-refund" onClick={()=>setUnrefunding(g)} style={{background:"none",border:"none",color:T.greenText,fontSize:12,fontWeight:700,cursor:"pointer",padding:"2px 6px"}}>Undo refund</button>}
                              {/* IMPORT-11: a scheduled gift has not come in, so no Refund until its day */}{!isReadOnly&&g.amount>0&&!g.refund_of&&!g.refunded_in_full&&!g.scheduled&&<button data-testid="dp-gift-refund" onClick={()=>setRefunding({gift:g,leftCents:Math.round(g.amount*100)+giftsFull.filter(x=>x.refund_of===g.id).reduce((n,x)=>n+Math.round(x.amount*100),0)})} style={{background:"none",border:"none",color:T.ink3,fontSize:12,cursor:"pointer",padding:"2px 6px"}}>Refund</button>}
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table></>
              )}
              {unrefunding&&(<UndoRefundDialog refund={unrefunding} onClose={()=>setUnrefunding(null)} onSaved={()=>loadGiftsFull({money:true})}/>)}
              {refunding&&(<RefundDialog gift={refunding.gift} leftCents={refunding.leftCents} onClose={()=>setRefunding(null)} onSaved={()=>loadGiftsFull({money:true})}/>
              )}
            </div>

            {/* Pledges — a promise to give $X by a future date. Past-due
                unfulfilled pledges get reminders on the same cadence as the
                recurring-gift dunning system (see processPledgeReminders in
                server.js). Distinct from both Gift History above (money
                already received) and Planned Giving below (bequests/trusts,
                no due date). */}
            <div>
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
                <div style={{fontSize:12,fontWeight:700,color:T.ink}}>Pledges</div>
                <button onClick={()=>setAddPledgeOpen(true)} disabled={isReadOnly} title={isReadOnly?"Reactivate your subscription to make changes.":undefined} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"5px 10px",color:T.ink3,fontSize:11,cursor:isReadOnly?"not-allowed":"pointer",opacity:isReadOnly?0.5:1}}>+ Add Pledge</button>
              </div>
              <div style={{marginTop:-6,marginBottom:8}}><MailTypeSwitches keys={["pledge_reminder"]} from="pledges"/></div>
              {/* FORMS-1 item 1: Cancel, Escape, Back and a refresh ask before her typing goes; "+ Add Pledge" only opens it */}
              {addPledgeOpen&&<LeaveGuarded onClose={()=>setAddPledgeOpen(false)} data-testid="dp-add-pledge-form" style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:10,padding:"14px",marginBottom:10}}>{leavePledge=><>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
                  <AmountInput value={pledgeForm.amount} onChange={e=>setPledgeForm(p=>({...p,amount:e.target.value}))} placeholder="Pledged amount ($)" data-testid="dp-pledge-amount" style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 10px",color:T.ink,fontSize:12,outline:"none"}} {...pledgeReq.field("amount")}/>
                  <FieldMsg {...pledgeReq.msg("amount")}/>
                </div>
                <PledgeSchedule value={pledgeForm.sched||emptySchedule(pledgeForm.dueDate)} amount={pledgeForm.amount}
                  onChange={sc=>{pledgeReq.clear("due");setPledgeForm(p=>({...p,sched:sc,...scheduleBody(sc)}));}}/>
                <FieldMsg {...pledgeReq.msg("due")}/>
                {/* Attribution FIX — a pledge attributes at pledge time (capital
                    campaigns are mostly pledges). Payments against it inherit the
                    campaign; the campaign shows this as "pledged" until paid. */}
                {!campaigns&&<div style={{fontSize:12,color:T.ink3,marginBottom:8}}>{campaigns===false?"The campaigns didn't load. Reload the page to see them.":"Loading campaigns…"}</div>}
                {campaigns?.length>0&&(
                  <select value={pledgeForm.campaignId} onChange={e=>setPledgeForm(p=>({...p,campaignId:e.target.value}))}
                    style={{width:"100%",boxSizing:"border-box",background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 10px",color:T.ink,fontSize:12,outline:"none",marginBottom:8,cursor:"pointer"}}>
                    <option value="">No campaign (general pledge)</option>
                    {campaigns.map(c=><option key={c.id} value={c.id}>Counts toward: {c.name}</option>)}
                  </select>
                )}
                <input value={pledgeForm.notes} onChange={e=>setPledgeForm(p=>({...p,notes:e.target.value}))} placeholder="Notes (optional)" style={{width:"100%",background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 10px",color:T.ink,fontSize:12,outline:"none",boxSizing:"border-box",marginBottom:8}}/>
                <div style={{display:"flex",gap:8}}>
                  <button onClick={()=>{if(amountsOk(pledgeForm.amount)&&pledgeReq.check([["amount",Number(pledgeForm.amount)>0,"Type the amount pledged."],["due",!!pledgeForm.dueDate,"Pick when it is due."]]))addPledge();}} disabled={pledgeSaving} data-testid="dp-pledge-save" style={{background:T.greenDk,border:"none",borderRadius:8,padding:"7px 14px",color:T.onFill,fontSize:12,fontWeight:700,cursor:"pointer"}}>Save</button>
                  <button onClick={leavePledge} data-testid="dp-add-pledge-cancel" style={{background:T.bg,border:"none",borderRadius:8,padding:"7px 12px",color:T.ink3,fontSize:12,cursor:"pointer"}}>Cancel</button>
                </div>
              </>}</LeaveGuarded>}
              {pledges.length===0?<div style={{fontSize:12,color:T.ink3,fontStyle:"italic"}}>No pledges on file</div>:(
                <div style={{display:"flex",flexDirection:"column",gap:6}}>
                  {pledges.map(pl=>{
                    const PL_META={open:{label:"Open",color:T.greenText},fulfilled:{label:"Fulfilled",color:T.greenText},written_off:{label:"Written off",color:T.ink3}};
                    const meta=PL_META[pl.status]||PL_META.open;
                    // DEFINE-1: overdue is the schedule's (shared/numbers/pledgeSchedule.js overdueOf, from the server), never the reminder mark.
                    const isOverdue=pl.status==="open"&&!!(pl.overdueNow&&pl.overdueNow.overdue);
                    const daysOver=isOverdue?pl.overdueNow.days:null;
                    return(
                      <div key={pl.id} id={`pledge-${pl.id}`} style={{background:T.white,border:`1px solid ${isOverdue?alpha(T.gold, "40"):T.bg3}`,borderLeft:`3px solid ${isOverdue?T.gold:meta.color}`,borderRadius:10,padding:"10px 14px",display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}>
                        <div>
                          <div style={{display:"flex",alignItems:"center",gap:7,flexWrap:"wrap"}}>
                            <span style={{fontSize:14,fontWeight:800,color:T.ink}}>{fmtFull(pl.amount)}</span>
                            {/* FIX-55: a pledge over years says this year's installments and what is open in all */}
                            {pl.status==="open"&&pl.years>1&&<span data-testid="pledge-money" style={{fontSize:12,color:T.ink2,fontWeight:600}}>{pledgeMoneyWords({dueThisYearCents:Math.round((pl.dueThisYear||0)*100),openCents:Math.round((pl.balance||0)*100),years:pl.years,yearLabel:pl.dueYearLabel},c=>fmtFull(c/100))}</span>}
                            <span style={{background:T.white,color:T.ink,border:"1px solid "+meta.color,borderRadius:99,padding:"2px 8px",fontSize:10,fontWeight:800}}>{meta.label}</span>
                            {isOverdue&&<span data-testid="dp-pledge-overdue" style={{fontSize:10,fontWeight:800,color:T.brassText}}>{daysOver}d overdue{pl.reminderWords?` · ${pl.reminderWords}`:""}</span>}{/* HONEST-11: what really went (server/pledges/reminderWords.js) */}
                          </div>
                          <div style={{fontSize:11,color:T.ink3,marginTop:2}}>{(()=>{const ins=pl.installments||[],nx=ins.length>1&&pl.status==="open"?ins.find(i=>!i.paid):null;   /* GIFTS-1: the next installment, not the first */
                            /* PLEDGES-3: an open pledge says the summary's five values, the banner's own words */
                            if(pl.status==="open"&&pl.summary&&pl.summary.words)return <span data-testid="dp-pledge-row-words">{pl.summary.words}{Number(pl.unpaidCount)>1?` · ${countLabel(pl.unpaidCount,"installment")} left`:""}</span>;
                            return nx?`Next due ${displayDate(nx.dueDate)} · ${countLabel(Number.isFinite(pl.unpaidCount)?pl.unpaidCount:ins.filter(i=>!i.paid).length,"installment")} left`:`Due ${displayDate(pl.due_date)}`;   /* PLEDGES-2: the rail's count (unpaidCount), not every row */})()}{pl.campaign_id?(()=>{const c=campaigns.find(x=>x.id===pl.campaign_id);return c?` · counts toward ${c.name}`:"";})():""}</div>
                          {pl.notes&&<div style={{fontSize:12,color:T.ink3,marginTop:3,lineHeight:1.4}}>{pl.notes}</div>}
                          {pledgeEdit&&pledgeEdit.id===pl.id&&<LeaveGuarded onClose={()=>setPledgeEdit(null)} data-testid="pledge-edit" style={{display:"flex",gap:6,flexWrap:"wrap",marginTop:8}}>{leaveEdit=><>
                            <AmountInput aria-label="Amount" value={pledgeEdit.amount} onChange={e=>setPledgeEdit({...pledgeEdit,amount:e.target.value})} style={{width:100,border:"1px solid "+T.bg3,borderRadius:7,padding:"6px 8px",fontSize:12}}/>
                            <div style={{flexBasis:"100%"}}><PledgeSchedule testid="pledge-edit-schedule" value={pledgeEdit.sched} amount={pledgeEdit.amount}
                              onChange={sc=>setPledgeEdit({...pledgeEdit,sched:sc,dueDate:sc.firstDue})}/></div>
                            <input aria-label="Note" value={pledgeEdit.notes} onChange={e=>setPledgeEdit({...pledgeEdit,notes:e.target.value})} placeholder="Note" style={{flex:"1 1 140px",border:"1px solid "+T.bg3,borderRadius:7,padding:"6px 8px",fontSize:12}}/>
                            <button onClick={savePledgeEdit} style={{background:T.greenDk,border:"none",borderRadius:7,padding:"6px 12px",color:T.onFill,fontSize:12,fontWeight:700,cursor:"pointer"}}>Save</button>
                            <button onClick={leaveEdit} data-testid="pledge-edit-cancel" style={{background:"none",border:"none",color:T.ink3,fontSize:12,cursor:"pointer"}}>Cancel</button>
                          </>}</LeaveGuarded>}
                        </div>
                        <div style={{display:"flex",gap:6,alignItems:"center",flexShrink:0}}>
                          {pl.status==="open"&&<>
                            {isOverdue&&<button onClick={()=>resendPledgeReminder(pl.id)} disabled={isReadOnly||pledgeResendBusyId===pl.id||pledgeResentIds.has(pl.id)}
                              style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:6,padding:"5px 9px",color:T.ink2,fontSize:11,fontWeight:600,cursor:(isReadOnly||pledgeResendBusyId===pl.id||pledgeResentIds.has(pl.id))?"not-allowed":"pointer",opacity:(isReadOnly||pledgeResendBusyId===pl.id||pledgeResentIds.has(pl.id))?0.5:1}}>
                              {pledgeResentIds.has(pl.id)?"Sent ✓":pledgeResendBusyId===pl.id?"Sending…":"Resend reminder"}
                            </button>}
                            <button onClick={()=>setPledgeStatus(pl.id,"fulfilled")} disabled={isReadOnly} style={{background:T.wash,border:"1px solid "+T.greenDk,borderRadius:6,padding:"5px 9px",color:T.greenText,fontSize:11,fontWeight:600,cursor:isReadOnly?"not-allowed":"pointer"}}>Mark Fulfilled</button>
                            <button onClick={()=>setPledgeStatus(pl.id,"written_off",pl)} disabled={isReadOnly} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:6,padding:"5px 9px",color:T.ink3,fontSize:11,fontWeight:600,cursor:isReadOnly?"not-allowed":"pointer"}}>Write Off</button>
                          </>}
                          <EditedMarker item={pl}/>
                          {!isReadOnly&&<button onClick={()=>setPledgeEdit({id:pl.id,amount:String(pl.amount),dueDate:String(pl.due_date||"").slice(0,10),notes:pl.notes||"",sched:pledgeSched(pl)})} style={{background:"none",border:"1px solid "+T.bg3,borderRadius:6,padding:"5px 9px",color:T.ink2,fontSize:11,fontWeight:600,cursor:"pointer"}}>Edit</button>}
                          <button onClick={()=>deletePledge(pl.id,pl)} aria-label="Delete this pledge" style={{background:"none",border:"none",color:T.terraText,fontSize:14,cursor:"pointer",flexShrink:0,padding:"2px 4px"}}>×</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Planned Giving */}
            <div>
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
                <div style={{fontSize:12,fontWeight:700,color:T.ink,display:"flex",alignItems:"center",gap:7}}>
                  Planned Giving
                  {plannedGifts.length>0&&<span style={{background:T.wash,color:T.greenText,border:"1px solid "+T.bg3,borderRadius:99,padding:"2px 8px",fontSize:10,fontWeight:700}}>On file</span>}
                </div>
                <button onClick={()=>setAddPgOpen(v=>!v)} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"5px 10px",color:T.ink3,fontSize:11,cursor:"pointer"}}>+ Add</button>
              </div>
              {addPgOpen&&<div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:10,padding:"14px",marginBottom:10}}>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
                  <select value={pgForm.type} onChange={e=>setPgForm(p=>({...p,type:e.target.value}))} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 10px",color:T.ink,fontSize:12,outline:"none"}}>
                    {["bequest","charitable_remainder_trust","charitable_lead_trust","annuity","ira_beneficiary","life_insurance","real_estate","other"].map(t=><option key={t} value={t}>{t.replace(/_/g," ")}</option>)}
                  </select>
                  <AmountInput value={pgForm.estimated_value} onChange={e=>setPgForm(p=>({...p,estimated_value:e.target.value}))} placeholder="Estimated value ($)" style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 10px",color:T.ink,fontSize:12,outline:"none"}}/>
                  <DateInput value={pgForm.date_indicated} onChange={e=>setPgForm(p=>({...p,date_indicated:e.target.value}))} placeholder="Date indicated" style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 10px",color:T.ink,fontSize:12,outline:"none"}}/>
                  <input value={pgForm.notes} onChange={e=>setPgForm(p=>({...p,notes:e.target.value}))} placeholder="Notes" style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 10px",color:T.ink,fontSize:12,outline:"none"}}/>
                </div>
                <div style={{display:"flex",gap:8}}>
                  <button onClick={addPlannedGift} disabled={pgSaving} style={{background:T.gold500,border:"none",borderRadius:8,padding:"7px 14px",color:T.onBrass,fontSize:12,fontWeight:700,cursor:"pointer"}}>Save</button>
                  <button onClick={()=>setAddPgOpen(false)} style={{background:T.bg,border:"none",borderRadius:8,padding:"7px 12px",color:T.ink3,fontSize:12,cursor:"pointer"}}>Cancel</button>
                </div>
              </div>}
              {plannedGifts.length===0?<div style={{fontSize:12,color:T.ink3,fontStyle:"italic"}}>No planned giving on file</div>:(
                <div style={{display:"flex",flexDirection:"column",gap:6}}>
                  {plannedGifts.map(pg=>(
                    <div key={pg.id} style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 14px",display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:10}}>
                      <div>
                        <div style={{fontSize:13,fontWeight:700,color:T.greenText}}>{pg.typeWords||(pg.type||"").replace(/_/g," ")}</div>
                        {pg.estimatedValue>0&&<div style={{fontSize:12,color:T.ink3,marginTop:2}}>Est. {fmtFull(pg.estimatedValue)}</div>}
                        {/* MONEY-5 item 3: a civil day in words, never the column as the driver hands it */}
                        {pg.dateWords&&<div data-testid="dp-planned-date" style={{fontSize:11,color:T.ink3,marginTop:1}}>Indicated {pg.dateWords}</div>}
                        {pg.notes&&<div style={{fontSize:12,color:T.ink3,marginTop:3,lineHeight:1.4}}>{pg.notes}</div>}
                      </div>
                      <button onClick={()=>deletePlannedGift(pg.id)} style={{background:"none",border:"none",color:T.terraText,fontSize:12,cursor:"pointer",flexShrink:0,padding:"2px 4px"}}>×</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>}

          {/* Materials tab */}
          {/* Funds tab */}
          {dpTab==="giving"&&<div className="dp3-gutter" style={{padding:"0 var(--dp-gutter,40px) 24px",display:"flex",flexDirection:"column",gap:16}}>
            {fundLoading&&<div style={{textAlign:"center",color:T.ink3,fontSize:12,padding:24}}><Spin/></div>}
            {!fundLoading&&fundAffinity&&!fundAffinity.error&&fundAffinity.donorId===donor.id&&(()=>{
              const {affinity,unrestrictedTotal,restrictedTotal,totalGiving,activeFunds,restrictedPct,unrestrictedPct,definition}=fundAffinity;
              const maxFund=affinity.length>0?affinity[0].total:1;
              return(<>
                <div>
                  <div style={{fontSize:14,fontWeight:800,color:T.ink,marginBottom:14}}>What they support</div>
                  {affinity.length===0
                    ?<div style={{fontSize:13,color:T.ink3,fontStyle:"italic"}}>No fund-attributed gifts yet. Assign funds when logging gifts.</div>
                    :<div style={{display:"flex",flexDirection:"column",gap:10}}>
                      {affinity.map(f=>(
                        <div key={f.fundId||f.fundName} style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"14px 16px"}}>
                          <div style={{display:"flex",alignItems:"baseline",justifyContent:"space-between",marginBottom:6}}>
                            <div>
                              {/* FLOWS-15 item 4: the fund's one name and the one Restricted badge (FundName.jsx) */}
                              <FundName fund={f} style={{fontSize:13,fontWeight:700,color:T.ink}}/>
                            </div>
                            <div style={{textAlign:"right"}}>
                              <div style={{fontSize:14,fontWeight:800,color:T.ink}}>{fmtFull(f.total)}</div>
                              <div style={{fontSize:10,color:T.ink3}} data-testid="fund-share">{lifetimeShareWords(Math.round((Number(f.total)||0)*100),Math.round((Number(totalGiving)||0)*100),f.pct)}</div>
                            </div>
                          </div>
                          <div style={{background:T.bg3,borderRadius:99,height:6,overflow:"hidden",marginBottom:6}}>
                            <div style={{height:"100%",background:T.greenDk,borderRadius:99,width:`${Math.round(f.total/maxFund*100)}%`,transition:"width 0.4s"}}/>
                          </div>
                          <div style={{fontSize:11,color:T.ink3}}>{countLabel(f.giftCount, "gift")} · Last: {displayDate(f.lastDate)}</div>
                        </div>
                      ))}
                    </div>
                  }
                </div>

                <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"14px 16px"}}>
                  <div style={{fontSize:12,fontWeight:700,color:T.ink,marginBottom:10}}>Restricted vs Unrestricted</div>
                  {totalGiving>0?(()=>{
                    // LEDGER-2: both percents are the server's, and add to 100.
                    const rPct=restrictedPct||0,uPct=unrestrictedPct||0;
                    return(<>
                      <div style={{height:10,borderRadius:99,overflow:"hidden",display:"flex",marginBottom:8}}>
                        <div style={{width:`${rPct}%`,background:T.gold500,transition:"width 0.4s"}}/>
                        <div style={{flex:1,background:T.greenDk}}/>
                      </div>
                      <div style={{display:"flex",gap:16,fontSize:12}}>
                        <div style={{display:"flex",alignItems:"center",gap:5}}><span style={{width:10,height:10,borderRadius:2,background:T.gold500,display:"inline-block"}}/>Restricted: {fmtFull(restrictedTotal)} ({sharePercent(Math.round((Number(restrictedTotal)||0)*100),Math.round((Number(totalGiving)||0)*100),rPct)})</div>
                        <div style={{display:"flex",alignItems:"center",gap:5}}><span style={{width:10,height:10,borderRadius:2,background:T.greenDk,display:"inline-block"}}/>Unrestricted: {fmtFull(unrestrictedTotal)} ({sharePercent(Math.round((Number(unrestrictedTotal)||0)*100),Math.round((Number(totalGiving)||0)*100),uPct)})</div>
                      </div>
                      {definition&&<div style={{fontSize:11,color:T.ink3,marginTop:8}}>{definition}</div>}
                    </>);
                  })():<div style={{fontSize:12,color:T.ink3,fontStyle:"italic"}}>No giving data yet</div>}
                </div>

                {/* FLOWS-14 (W-1115-Finance-34X): a suggestion reads money given, never a refund: a fund
                    whose gifts net to $0 or less (a refund left alone, a gift refunded in full) is no suggestion. */}
                {/* FIX-92 item 3: and it asks only when they may be asked (the server's answer, shared/numbers/mayAsk.js). */}
                {fundAffinity.ask&&fundAffinity.ask.sentence&&<div data-testid="dp-fund-ask-held" style={{fontSize:12,color:T.ink2}}>{fundAffinity.ask.sentence}</div>}
                {fundAffinity.ask&&fundAffinity.ask.may&&affinity.some(f=>f.fundId&&Number(f.total)>0&&Number(f.giftCount)>0)&&(
                  <div data-testid="dp-fund-asks" style={{background:T.wash,border:"1px solid "+alpha(T.gold500, "40"),borderRadius:12,padding:"14px 16px"}}>
                    <div style={{fontSize:12,fontWeight:700,color:T.brassText,marginBottom:8}}>Suggested Asks</div>
                    {affinity.filter(f=>f.fundId&&Number(f.total)>0&&Number(f.giftCount)>0).slice(0,2).map(f=>(
                      <div key={f.fundId} style={{fontSize:12,color:T.ink,marginBottom:4}}>
                        This donor has given {fmtFull(f.total)} to <strong>{f.fundName}</strong>. Consider them for {f.fundName} campaign appeals.
                      </div>
                    ))}
                    {activeFunds.filter(f=>!affinity.find(a=>a.fundId===f.id)).length>0&&(
                      <div style={{fontSize:12,color:T.ink3,marginTop:8}}>
                        Not yet engaged with: {activeFunds.filter(f=>!affinity.find(a=>a.fundId===f.id)).map(f=>f.name).slice(0,3).join(", ")}
                      </div>
                    )}
                  </div>
                )}
              </>);
            })()}
            {!fundLoading&&(!fundAffinity||fundAffinity.error)&&<div data-testid="dp-fund-error" style={{fontSize:13,color:T.ink3,fontStyle:"italic",textAlign:"center",padding:24}}>{(fundAffinity&&fundAffinity.error)||"Could not load fund data."}</div>}
          </div>}

          {/* ── ASKS & PIPELINE (PROFILE-1 header) — everything the old "The
              ask" section held that the Overview's card does not: every
              proposal row, moves and pipeline asks, New ask, the weighted line. */}
          {dpTab==="giving"&&<div className="dp3-gutter" style={{padding:"24px var(--dp-gutter,40px)",display:"flex",flexDirection:"column",gap:16}}>
            {lockMajor(<ProposalsPanel donorId={donor.id} donorName={donor.name} isReadOnly={isReadOnly} canWrite={isTeam} data={propData||null} reload={reloadProps}
              title="Asks & pipeline" addLabel="+ New ask" testid="dp-the-ask"
              after={<div style={{marginTop:12}}>
              {/* Pipeline: Moves & Asks (BUILD-15). Every plan has it (FIX-32). */}
              {lockMajor(
                <div style={{borderTop:"1px solid "+T.bg3,paddingTop:10}}>
                  <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:7}}>
                    <div style={{fontSize:10,fontWeight:800,color:T.ink3}}>Moves and pipeline asks</div>
                    <div style={{display:"flex",gap:6}}>
                      {isTeam&&!isReadOnly&&<button onClick={addToPipeline} disabled={pipelineAdded} style={{background:pipelineAdded?"transparent":T.gold500,border:pipelineAdded?"1px solid "+T.bg3:"none",borderRadius:99,padding:"3px 10px",fontSize:11,fontWeight:700,color:pipelineAdded?T.ink3:T.onBrass,cursor:pipelineAdded?"default":"pointer"}}>{pipelineAdded?"✓ In pipeline":"+ Add to pipeline"}</button>}
                      {isTeam&&!isReadOnly&&<button onClick={()=>setAskOpen(v=>!v)} style={{background:"transparent",border:"1px solid "+T.bg3,borderRadius:99,padding:"3px 10px",fontSize:11,fontWeight:700,color:T.brassText,cursor:"pointer"}}>{askOpen?"Cancel":"+ Pipeline ask"}</button>}
                    </div>
                  </div>
                  {askOpen&&(
                    <div style={{display:"flex",gap:6,marginBottom:8,flexWrap:"wrap"}}>
                      <input value={askName} onChange={e=>setAskName(e.target.value)} placeholder="What's the ask? (optional)" style={{flex:"1 1 140px",border:"1px solid "+T.bg3,borderRadius:8,padding:"6px 9px",fontSize:12}}/>
                      <AmountInput value={askAmt} onChange={e=>setAskAmt(e.target.value)} placeholder="$ target" style={{width:100,border:"1px solid "+T.bg3,borderRadius:8,padding:"6px 9px",fontSize:12}}/>
                      <button onClick={addAsk} style={{background:T.greenDk,border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,fontWeight:700,color:T.onFill,cursor:"pointer"}}>Save</button>
                    </div>
                  )}
                  {opps.length>0&&(
                    <div style={{display:"flex",flexDirection:"column",gap:5,marginBottom:moves.length?10:0}}>
                      {opps.map(o=>(
                        <div key={o.id} style={{display:"flex",alignItems:"center",gap:8,fontSize:12,padding:"6px 8px",borderRadius:8,background:o.status==="open"?T.wash:T.bg2}}>
                          <span style={{fontWeight:700,color:T.ink}}>{o.name}</span>
                          <span style={{color:T.brassText,fontWeight:800}}>{fmtFull(o.target_amount)} ask</span>
                          {o.status==="won"&&<span style={{color:T.greenText,fontWeight:700}}>→ {fmtFull(o.gift_amount||0)} gift</span>}
                          {o.status==="lost"&&<span style={{color:T.brassText,fontWeight:700}}>lost</span>}
                          <span style={{marginLeft:"auto",display:"flex",gap:6}}>
                            {o.status==="open"&&isTeam&&!isReadOnly&&<>
                              <button onClick={()=>closeAsk(o,"won")} style={{background:T.greenDk,border:"none",borderRadius:6,padding:"2px 9px",fontSize:11,fontWeight:700,color:T.onFill,cursor:"pointer"}}>Won</button>
                              <button onClick={()=>closeAsk(o,"lost")} style={{background:"transparent",border:"1px solid "+T.bg3,borderRadius:6,padding:"2px 9px",fontSize:11,fontWeight:700,color:T.ink3,cursor:"pointer"}}>Lost</button>
                            </>}
                            {o.status!=="open"&&<span style={{fontSize:10,color:T.ink3}}>{o.status}</span>}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {moves.length>0&&(
                    <div style={{display:"flex",flexDirection:"column",gap:4}}>
                      {moves.slice(0,6).map(m=>(
                        <div key={m.id} style={{fontSize:12,color:T.ink2,paddingLeft:10,borderLeft:"2px solid "+T.bg3}}>
                          <div><span style={{fontWeight:700,color:T.ink}}>{cap(m.from_stage)} → {cap(m.to_stage)}</span> <span style={{color:T.ink3}}>· {m.officer_name||"no officer"} · {new Date(m.created_at).toLocaleDateString("en-US",{month:"short",day:"numeric"})}</span></div>
                          {m.description&&<div style={{color:T.ink3,fontSize:11}}>{m.description}</div>}
                        </div>
                      ))}
                    </div>
                  )}
                  {isTeam&&moves.length===0&&opps.length===0&&<div style={{fontSize:11,color:T.ink3}}>No moves logged yet. Move this donor on the Pipeline board.</div>}
                </div>
              )}
              </div>}>
          {/* The stage, and the smart moves that argue for changing it. Both
              are the major-gifts layer, which every plan includes (FIX-32). */}
          {isTeam&&<div data-testid="dp-move-stage" style={{marginBottom:12}}>
            <div style={{marginTop:9,fontSize:11.5,color:T.ink3,lineHeight:1.55}} data-testid="dp-ask-suggest">
              {/* FIX-24 2c: The Ask says the same next step as the rail; the
                  stage's general advice only when there is no open step. FIX-66 item 4: it is the open step,
                  never a second "Next" line (the profile has one, thank first while a gift waits). */}
              {dpItems.length>0&&dpItems[0].nextStep?.label
                ?`Open step: ${proposalsKnown?stepAgainstProposals(dpItems[0].nextStep.label,openProposals.length).label:dpItems[0].nextStep.label}.`.replace(/([.!?])\.$/,"$1")
                :STAGE_ACTION[donor.stage||"cultivate"]}
            </div>
            {(() => {
              // Smart-move suggestions (BUILD-22) — surfaced, never auto-applied.
              // Lapsed is set automatically elsewhere; these are the judgment
              // moves the officer owns, offered one-click. They sit WITH the
              // stage now, because that is the only thing they are about.
              const shown=moveSuggestions.filter(s=>!dismissedSug.includes(s.signal));
              if(!shown.length) return null;
              return <div style={{marginTop:12,display:"flex",flexDirection:"column",gap:8}}>
                {shown.map(s=>(
                  <div key={s.signal} style={{background:T.bg,borderLeft:"3px solid "+T.gold500,borderRadius:8,padding:"10px 12px"}}>
                    <div style={{fontSize:12,color:T.ink,lineHeight:1.5,marginBottom:8}}>{s.reason}</div>
                    <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
                      {s.toStage&&!isReadOnly&&(
                        <button onClick={()=>acceptSuggestion(s)} style={{background:T.gold500,border:"none",borderRadius:7,padding:"5px 12px",color:T.onBrass,fontSize:11,fontWeight:800,cursor:"pointer",fontFamily:"inherit"}}>
                          Accept → {STAGES.find(st=>st.id===s.toStage)?.label||s.toStage}
                        </button>
                      )}
                      <button onClick={()=>dismissSuggestion(s)} style={{background:"transparent",border:"1px solid "+T.bg3,borderRadius:7,padding:"5px 12px",color:T.ink3,fontSize:11,fontWeight:700,cursor:"pointer",fontFamily:"inherit"}}>Dismiss</button>
                    </div>
                  </div>
                ))}
              </div>;
            })()}
          </div>}
            {/* ENGAGE-1 §3 — the suggested ask, from their own gifts only. */}
            {scores&&scores.suggestedAsk&&<SuggestedAskLine ask={scores.suggestedAsk} style={{margin:"0 0 10px"}}/>}
            </ProposalsPanel>)}

          </div>}
  </>;
}

export { GivingTab };
