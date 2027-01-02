// components/profile/ProfileDialogs.jsx (PROFILE-3): part of the donor profile, cut from DonorProfile.jsx.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { Modal, T, alpha, fmtFull } from "../shared";
import { useLiveRead } from "../../lib/liveRead";
import { cancelHeld } from "../../lib/cancelPlan";
import { errorMessage } from "../../lib/domainError";
import { linkedPeople } from "../../lib/linkedPeople";

// FIX-161: before somebody is erased, a card that can still be charged. `onSay` hears { ok, stays }: whether Erase may be pressed,
// and whether she ticked the box. Until the answer is in, and when it can't be had, it may not.
// FIX-241: the same answer names the records merged into theirs, which are erased with them.
function AlsoErased({merged}){
  const n=merged.length;
  if(!n) return null;
  return (<p data-testid="dp-erase-merged" style={{margin:"12px 0"}}>This also erases {n===1?"the record":`the ${n} records`} merged into theirs: {merged.map((m,i)=>
    <span key={i}>{i===0?"":i===n-1?" and ":", "}<strong>{m.name}</strong>, merged {m.on}</span>)}. After that the {n===1?"merge":"merges"} can't be undone.{merged.some(m=>m.canUndo)?" If they are two different people, undo the merge first, in Data health.":""}</p>);
}
function ErasePlan({donor,onSay}){
  const [any,setAny]=useState(false),[busy,setBusy]=useState(false),[said,setSaid]=useState("");
  const {data,error,reload}=useLiveRead("profile.erase-plan",["person","gift"],()=>apiFetch(`/donors/${donor.id}/erase-check`,{cache:"no-store"}),[donor.id]);
  const bad=!!error, c=bad?null:data, has=!!(c&&c.sentence);
  useEffect(()=>{ onSay({ok:!!c&&(!has||any),stays:has&&any}); },[c,has,any]);
  // The same confirm and the same cancel as Recurring (lib/cancelPlan.js); the box then reads again what is left.
  const cancel=async()=>{ setBusy(true); setSaid("");
    try{ setSaid(await cancelHeld(donor,c)||""); }catch(e){ setSaid(errorMessage(e,"The plan was not canceled.")); }
    setBusy(false); reload(); };
  const also=<AlsoErased merged={(c&&c.merged)||[]}/>;
  if(!bad&&!has) return <>{also}{said&&<div role="status" style={{margin:"12px 0"}}>{said}</div>}</>;
  return (<>{also}<div data-testid="dp-erase-plan" style={{borderLeft:"3px solid "+T.gold500,padding:"2px 0 2px 12px",margin:"12px 0"}}>
    {bad?<div role="alert">Steward couldn't check this record. <button type="button" onClick={reload} style={{background:"none",border:"none",padding:0,font:"inherit",color:T.ink,textDecoration:"underline",cursor:"pointer"}}>Try again.</button></div>
      :<><div>{c.sentence}</div>
        <div style={{display:"flex",gap:14,alignItems:"center",flexWrap:"wrap",marginTop:8}}>
          <button type="button" data-testid="dp-erase-cancel-plan" disabled={busy} onClick={cancel} style={{background:T.white,color:T.ink,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 14px",fontSize:13,fontWeight:700,cursor:"pointer",fontFamily:"inherit"}}>Cancel the plan</button>
          <label style={{display:"flex",gap:7,alignItems:"center",fontSize:13}}><input type="checkbox" checked={any} onChange={e=>setAny(e.target.checked)}/>Erase anyway and leave the plan running</label>
        </div>{said&&<div role="status" style={{marginTop:8}}>{said}</div>}</>}
  </div></>);
}

function ProfileDialogs({relationships=[],createHousehold,donor,eraseAsked,setEraseAsked,eraseChoices,eraseBusy,eraseMsg,eraseOpen,erasePerson,eraseWord,hhModalOpen,hhPeople,hhPick,hhSearch,isAdmin,setEraseOpen,setEraseWord,setHhModalOpen,setHhPick,setHhSearch}){
  const [plan,setPlan]=useState({ok:false,stays:false});   // FIX-161
  const canErase=eraseWord==="ERASE"&&!!eraseAsked&&plan.ok;
  // STALE-2: person-to-person links only (a "works at" organization is not household).
  const hhLinked=linkedPeople({relationships,donorId:donor.id}).filter(x=>x.rel&&!x.rel.side&&!x.rel.relatedDonorDeceased);
  const hhLinkedIds=new Set(hhLinked.map(x=>x.id));
  return <>
          {/* Dialogs any tab can open (PROFILE-1 header). */}
              {hhModalOpen&&(
                <Modal onClose={()=>setHhModalOpen(false)} width={440} zIndex={1000}
                  backdrop="rgba(var(--t-shade,15,26,18),0.5)" blur={false} padding={20}
                  ariaLabel="Group into a household" dialogStyle={{background:T.bg,borderRadius:16,maxHeight:"80vh"}}>
                  <div style={{display:"flex",flexDirection:"column",gap:12}}>
                    <div style={{fontFamily:"var(--font-serif)",fontSize:19,color:T.ink}}>Group {donor.name} into a household</div>
                    <div style={{fontSize:12,color:T.ink3}}>Pick the spouse/partner(s) to combine with. {donor.name} becomes the primary. Hard credit stays with each donor; only the relationship view combines.</div>
                    <input value={hhSearch} onChange={e=>setHhSearch(e.target.value)} placeholder="Search donors…" style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:9,padding:"9px 12px",fontSize:13,color:T.ink,outline:"none"}}/>
                    <div style={{overflowY:"auto",display:"flex",flexDirection:"column",gap:4,flex:1}}>
                      {/* STALE-2: the people already linked to them (the rail's list,
                          lib/linkedPeople.js) come first, so a spouse is never lost in a search. */}
                      {hhLinked.length>0&&<div data-testid="hh-linked" style={{display:"flex",flexDirection:"column",gap:4,marginBottom:6}}>
                        <div style={{fontSize:11,fontWeight:700,color:T.ink3}}>Linked to {donor.name}</div>
                        {hhLinked.map(({rel:r})=>{
                          const picked=hhPick.has(r.relatedDonorId);
                          return(
                            <label key={"l:"+r.relatedDonorId} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 10px",borderRadius:9,background:picked?T.wash:T.white,border:"1px solid "+(picked?T.greenLine:T.bg3),cursor:"pointer"}}>
                              <input type="checkbox" checked={picked} onChange={()=>{const n=new Set(hhPick);n.has(r.relatedDonorId)?n.delete(r.relatedDonorId):n.add(r.relatedDonorId);setHhPick(n);}} style={{accentColor:T.greenLine}}/>
                              <span style={{fontSize:13,fontWeight:600,color:T.ink}}>{r.relatedDonorName}</span>
                              <span style={{fontSize:11,color:T.ink3}}>{String(r.relationshipType||"").replace(/_/g," ")}</span>
                              <span style={{marginLeft:"auto",fontSize:11,color:T.ink3}}>Lifetime {fmtFull(r.relatedDonorTotalGiving||0)}</span>
                            </label>
                          );
                        })}
                      </div>}
                      {hhPeople.filter(x=>x.id!==donor.id&&!x.householdId&&!hhLinkedIds.has(x.id)).slice(0,40).map(x=>{
                        const picked=hhPick.has(x.id);
                        return(
                          <label key={x.id} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 10px",borderRadius:9,background:picked?T.wash:T.white,border:"1px solid "+(picked?T.greenLine:T.bg3),cursor:"pointer"}}>
                            <input type="checkbox" checked={picked} onChange={()=>{const n=new Set(hhPick);n.has(x.id)?n.delete(x.id):n.add(x.id);setHhPick(n);}} style={{accentColor:T.greenLine}}/>
                            <span style={{fontSize:13,fontWeight:600,color:T.ink}}>{x.name}</span>
                            <span style={{marginLeft:"auto",fontSize:11,color:T.ink3}}>{fmtFull(x.total||0)}</span>
                          </label>
                        );
                      })}
                    </div>
                    <div style={{display:"flex",justifyContent:"flex-end",gap:8}}>
                      <button onClick={()=>{setHhModalOpen(false);setHhPick(new Set());}} style={{background:"transparent",border:"1px solid "+T.bg3,borderRadius:9,padding:"9px 16px",fontSize:13,fontWeight:700,color:T.ink3,cursor:"pointer"}}>Cancel</button>
                      <button onClick={createHousehold} disabled={hhPick.size===0} style={{background:hhPick.size?T.greenDk:T.bg3,color:T.onFill,border:"none",borderRadius:9,padding:"9px 18px",fontSize:13,fontWeight:700,cursor:hhPick.size?"pointer":"not-allowed"}}>Create household</button>
                    </div>
                  </div>
                </Modal>
              )}
            {isAdmin&&eraseOpen&&(<Modal onClose={()=>setEraseOpen(false)} width={520} title="Erase this person">
              <div data-testid="dp-erase-confirm" style={{fontSize:13.5,color:T.ink,lineHeight:1.55}}>
                <strong>Erase {donor.name}?</strong> Their name, contact details, notes, survey answers, files, tags, photo and every logged email, meeting and conversation are removed for good. Their gifts stay on your books with no name, on their own line in Finance. Your totals no longer count them. Receipts already issued keep their number and amount, without the name. If they asked not to be emailed, their address stays on your do-not-email list so they are never mailed again. Steward can't read names inside scans or photos, and doesn't look in files attached to other people's emails, so check those yourself: one may still name them. This cannot be undone.
                <ErasePlan donor={donor} onSay={setPlan}/>
                {/* ERASE-3: who asked goes on the erasure's permanent record, which never holds their name. */}
                <label style={{display:"flex",flexDirection:"column",gap:4,marginTop:10,fontWeight:700,fontSize:12.5}}>Who asked for this?
                  <select data-testid="dp-erase-asked" value={eraseAsked} onChange={e=>setEraseAsked(e.target.value)} aria-label="Who asked for this"
                    style={{border:"1px solid "+T.bg3,borderRadius:8,padding:"8px 10px",fontSize:13,fontFamily:"inherit",fontWeight:400,maxWidth:360}}>
                    <option value="">Pick one…</option>
                    {(eraseChoices||[]).map(c=><option key={c.key} value={c.key}>{c.words}</option>)}
                  </select>
                  <span style={{fontWeight:400,color:T.ink3}}>The erasure gets a record in Settings, Privacy, with a certificate you can send them. It keeps who asked and the counts, never their name.</span>
                </label>
                <div style={{display:"flex",gap:8,marginTop:10,flexWrap:"wrap",alignItems:"center"}}>
                  <input value={eraseWord} onChange={e=>setEraseWord(e.target.value)} placeholder="Type ERASE" aria-label="Type ERASE to confirm"
                    style={{border:"1px solid "+T.bg3,borderRadius:8,padding:"8px 10px",fontSize:13,fontFamily:"inherit",width:140}}/>
                  <button type="button" data-commit disabled={!canErase||eraseBusy} onClick={()=>erasePerson(plan.stays)}
                    style={{background:canErase?T.terracotta:T.bg3,border:"none",borderRadius:8,padding:"9px 16px",color:T.onFill,fontSize:13,fontWeight:700,cursor:canErase?"pointer":"not-allowed"}}>{eraseBusy?"Erasing…":"Erase for good"}</button>
                  <button onClick={()=>setEraseOpen(false)} style={{background:"none",border:"none",color:T.ink3,fontSize:13,cursor:"pointer"}}>Cancel</button>
                </div>
                {eraseMsg&&<div role="status" style={{marginTop:8}}>{eraseMsg}</div>}
              </div>
            </Modal>)}
  </>;
}

export { ProfileDialogs };
