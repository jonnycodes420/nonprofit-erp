// components/profile/RelatedModal.jsx (PROFILE-3): part of the donor profile, cut from DonorProfile.jsx.
import { Modal, PersonMark, Pill, Spin, T, alpha, activeMark, fmtFull } from "../shared";
import { RecordLink } from "../RecordLink";
import { householdHref } from "../../lib/appUrls";
import { EditedMarker } from "../RecordHistory";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { Figure } from "../Figure";
import { relationshipLabelsFor, throughWords, CONNECT_PICKS } from "./profileShared";
import { linkedPeople } from "../../lib/linkedPeople";
import { HouseholdShared } from "./HouseholdShared";   // HOUSEHOLD-1 item 3

import { relationshipOptions, relationshipTypeLabel } from "../../lib/relationshipOptions";   // FLOWS-10 item 7
import { askConfirm } from "../ConfirmDialog";
import { offerUndo } from "../EditHistory";

// SAFE-EDIT-1 item 3 · DELETE SAYS DELETE, AND ONE MEMBER CAN LEAVE. "Remove" beside the
// household's name deleted the whole household with no question ("Deleted the household."),
// and nobody could take one person out. Now the household's button is "Delete household" and
// asks; each member has "Remove <name> from household"; both offer Undo, and the open dialog
// reads the household again when Undo lands.
async function deleteHousehold(household, refresh) {
  const n = household.members.length;
  if (!(await askConfirm({ title: `Delete ${household.name}?`, danger: true, yes: "Delete household", no: "Keep it",
    body: `The ${n} ${n === 1 ? "person stays" : "people stay"}, with their own gifts; only the grouping goes. You can undo it for a minute, or from Recent changes.` }))) return;
  const r = await apiFetch(`/households/${household.id}`, { method: "DELETE" });
  await refresh();
  offerUndo({ ...r, message: `Deleted ${household.name}. Its people are as they were.` }, "household", refresh);
}
async function removeMember(household, m, refresh) {
  const before = household.members.map(x => x.id);
  const rest = before.filter(id => id !== m.id);
  const last = rest.length < 2;
  if (last) {
    const other = household.members.find(x => x.id !== m.id);
    if (!(await askConfirm({ title: `Remove ${m.name} from ${household.name}?`, danger: true, yes: "Remove and delete household", no: "Keep them",
      body: `That leaves ${other ? other.name : "one person"} on their own, so ${household.name} is deleted too. Everyone keeps their own gifts.` }))) return;
    const r = await apiFetch(`/households/${household.id}`, { method: "DELETE" });
    await refresh();
    offerUndo({ ...r, message: `Removed ${m.name}; ${household.name} is deleted.` }, "household", refresh);
    return;
  }
  await apiFetch(`/households/${household.id}`, { method: "PUT", body: JSON.stringify({ memberIds: rest }) });
  await refresh();
  offerUndo({ message: `Removed ${m.name} from ${household.name}.`, undoSeconds: 60,
    undoAction: async () => { const u = await apiFetch(`/households/${household.id}`, { method: "PUT", body: JSON.stringify({ memberIds: before }) }); await refresh(); return u; } }, "household member", refresh);
}
// FIX-83: the search box takes the cursor when the picker opens, from About or from here; after the dialog has placed its own focus.
const focusOnOpen = el => { if (el) setTimeout(() => { el.focus(); el.scrollIntoView && el.scrollIntoView({ block: "nearest" }); }, 0); };
function RelatedModal({donor,household,isReadOnly,linkDonor,onSelectRelatedDonor,refreshSoftCredit,relErr,relLoading,relPickerOpen,relPickerResults,relPickerPending,relSaving,relSearch,relType,relatedOpen,relationships,removeFromHousehold,retypeRelationship,setHhModalOpen,setRelErr,setRelPickerOpen,setRelSearch,setRelType,setRelatedOpen,softCredit,unlinkDonor}){
  // MENU-1 — the types as this record reads them ("Gives through" on a person, "Owned by" on a business).
  const DONOR_RELATIONSHIP_LABELS=relationshipLabelsFor(donor);
  const linked=linkedPeople({household,relationships,donorId:donor.id});   // STALE-2: the rail's list
  return <>
          {/* Related tab — manual household/spouse/family/employer_match
              links. No auto-detection (matching last name, address, etc.) —
              a real fast-follow idea, not built here. */}
          {relatedOpen&&<Modal onClose={()=>{setRelatedOpen(false);setRelPickerOpen(false);}} width={720} title="Household and related">
          <div data-testid="dp-related" style={{display:"flex",flexDirection:"column",gap:16}}>
            {/* PROFILE-1 (header) — the household, in full, moved here from the Overview. */}
            {/* Household and relationships (BUILD-14; FIX-14 Part 3: one line when there is none) */}
            <div data-testid="dp-household" style={household?{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"14px 16px",display:"flex",flexDirection:"column",gap:12}:{padding:"4px 2px",display:"flex",flexDirection:"column",gap:8}}>
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                <span style={{fontSize:10,fontWeight:800,color:T.ink3}}>Household and relationships</span>
                {household
                  ?<RecordLink to={householdHref(household.id)} data-record-link="household" style={{fontSize:12,color:T.ink,fontWeight:700,textDecoration:"underline dotted"}}>{household.name}</RecordLink>
                  :<span style={{fontSize:12,color:T.ink3,fontStyle:"italic"}}>Not in a household</span>}
                {household&&<EditedMarker item={household}/>}
                {household&&!isReadOnly&&<button data-testid="dp-household-rename" onClick={async()=>{
                    const name=window.prompt("Household name",household.name||"");
                    if(!name||!name.trim()||name.trim()===household.name)return;
                    try{await apiFetch(`/households/${household.id}`,{method:"PUT",body:JSON.stringify({name:name.trim()})});refreshSoftCredit();}
                    catch(e){alert(errorMessage(e,"The household could not be renamed."));}}}
                  style={{background:"none",border:"none",padding:0,color:T.ink3,fontSize:11,fontWeight:600,textDecoration:"underline",cursor:"pointer",fontFamily:"inherit"}}>Rename</button>}
                {household
                  ?!isReadOnly&&<button key="hh-delete" type="button" data-testid="dp-household-delete" onClick={()=>deleteHousehold(household,refreshSoftCredit).catch(e=>alert(errorMessage(e,"The household could not be deleted.")))} style={{marginLeft:"auto",background:"transparent",border:"1px solid "+T.bg3,borderRadius:7,padding:"3px 9px",color:T.ink,fontSize:11,fontWeight:700,cursor:"pointer"}}>Delete household</button>
                  :!isReadOnly&&<button key="hh-group" type="button" data-testid="dp-household-group" onClick={()=>setHhModalOpen(true)} style={{marginLeft:"auto",background:"transparent",border:"1px solid "+T.bg3,borderRadius:7,padding:"3px 9px",color:T.greenText,fontSize:11,fontWeight:700,cursor:"pointer"}}>+ Group into household</button>}
              </div>
              {household&&(
                <>
                  <div style={{display:"flex",gap:18,flexWrap:"wrap"}}>
                    <div><div style={{fontSize:10,color:T.ink3}}>Hard credit</div><div style={{fontSize:16,fontWeight:800,color:T.ink}}>{softCredit?.householdSources?<Figure variant="inline" kind="money" value={softCredit.hardCredit||0} label="Hard credit" definition="This person's own lifetime giving: the gifts credited to them." source={softCredit.householdSources.hardCredit}/>:fmtFull(softCredit?.hardCredit||0)}</div></div>
                    <div><div style={{fontSize:10,color:T.ink3}}>Soft credit</div><div style={{fontSize:16,fontWeight:800,color:T.brassText}}>{softCredit?.householdSources?<Figure variant="inline" kind="money" value={softCredit.softCredit||0} label="Soft credit" definition="The lifetime giving of everyone else in this household, credited to this person through the household." source={softCredit.householdSources.softCredit}/>:fmtFull(softCredit?.softCredit||0)}</div></div>
                    <div style={{borderLeft:"1px solid "+T.bg3,paddingLeft:18}}><div style={{fontSize:10,color:T.ink3}}>Household combined</div><div style={{fontSize:16,fontWeight:800,color:T.ink}}>{household.combined_source?<Figure variant="inline" kind="money" value={household.combined_giving} label="Household combined" definition="Each person in this household, with their lifetime giving. Someone who was deleted is not counted." source={household.combined_source}/>:fmtFull(household.combined_giving)}</div></div>
                  </div>
                  <div style={{display:"flex",flexDirection:"column",gap:5}}>
                    {household.members.map(m=>(
                      <div key={m.id} data-testid="dp-hh-member" tabIndex={0} aria-label={m.name} onKeyDown={e=>{if(e.key==="Enter"&&e.target===e.currentTarget&&m.id!==donor.id&&onSelectRelatedDonor)onSelectRelatedDonor(m.id);}} onClick={()=>m.id!==donor.id&&onSelectRelatedDonor&&onSelectRelatedDonor(m.id)} style={{display:"flex",alignItems:"center",gap:8,fontSize:12,padding:"6px 8px",borderRadius:8,background:m.id===donor.id?T.wash:"transparent",cursor:m.id!==donor.id?"pointer":"default"}}>
                        {/* BUILD-94 Part 1 — a household is the one place a
                            row names several people at once; faces are what
                            tell them apart at a glance. */}
                        <PersonMark id={m.id} name={m.name} size={22}/>
                        <span style={{fontWeight:m.id===donor.id?800:600,color:T.ink}}>{m.name}</span>
                        {m.is_primary&&<span style={{background:T.gold500,color:T.onBrass,borderRadius:99,padding:"1px 7px",fontSize:9,fontWeight:800}}>Primary</span>}
                        <span style={{marginLeft:"auto",color:T.ink3}} onClick={e=>e.stopPropagation()}>{m.source?<Figure variant="cell" kind="money" value={m.total_giving} label={`${m.name}: lifetime giving`} source={m.source}/>:fmtFull(m.total_giving)}</span>
                        {!isReadOnly&&<button type="button" data-testid="dp-hh-remove-member" onClick={e=>{e.stopPropagation();removeMember(household,m,refreshSoftCredit).catch(x=>alert(errorMessage(x,"They could not be removed from the household.")));}}
                          style={{background:"none",border:"none",padding:"0 2px",color:T.ink3,fontSize:11,fontWeight:600,textDecoration:"underline",cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap"}}>Remove {m.name} from household</button>}
                      </div>
                    ))}
                  </div>
                  <div style={{fontSize:11,color:T.ink3}}>Combined view only: each gift's hard credit stays with the donor who gave it.</div>
                  <HouseholdShared household={household} isReadOnly={isReadOnly} onLogged={()=>refreshSoftCredit&&refreshSoftCredit()}/>
                </>
              )}
            </div>
            {/* FIX-49 decision 8: one household grouping. The "Household Giving" banner
                summed spouse links, a second grouping; the household panel above is the one. */}

            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between"}}>
              <div style={{fontSize:14,fontWeight:800,color:T.ink}}>Linked people</div>
              {!isReadOnly&&!relPickerOpen&&<button data-testid="dp-rel-link" onClick={()=>{setRelPickerOpen(true);setRelErr("");}} style={{background:T.greenDk,border:"none",borderRadius:7,padding:"6px 12px",color:T.onFill,fontSize:12,fontWeight:700,cursor:"pointer"}}>+ Link someone</button>}
            </div>
            {/* POLISH-4 — "Link someone" opens here. POLISH-8 (W-1109-Donors-49X): the picker sits under
                the button that opens it, and the button only opens it (it used to toggle, so with the
                picker already open from About it closed it, and above a tall household it opened out of sight).
                FIX-83: with the picker open the button had nothing left to do, so it is not drawn then. */}
            {relPickerOpen&&(
              <div data-testid="dp-rel-picker" style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:10,padding:12,display:"flex",flexDirection:"column",gap:8}}>
                <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                  {/* CONNECT-1: and how they came in, from either end (Introduced by… / Introduced…) */}
                  {[...DONOR_RELATIONSHIP_LABELS,...CONNECT_PICKS.map(([v,l])=>[v,l])].map(([v,l])=>(
                    <button key={v} data-testid={`dp-rel-type-${v}`} aria-pressed={relType===v} onClick={()=>setRelType(v)} style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:7,padding:"5px 10px",color:T.ink3,fontSize:11,fontWeight:600,cursor:"pointer",...activeMark(relType===v,"bottom")}}>{l}</button>
                  ))}
                </div>
                <input ref={focusOnOpen} data-testid="dp-rel-search" value={relSearch} onChange={e=>setRelSearch(e.target.value)} placeholder="Search people and organizations by name…" style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:8,padding:"8px 12px",color:T.ink,fontSize:13,outline:"none"}}/>
                {relSearch.trim()&&(
                  <div style={{display:"flex",flexDirection:"column",gap:4,maxHeight:180,overflowY:"auto"}}>
                    {relPickerResults.length===0
                      ?<div style={{fontSize:12,color:T.ink3,fontStyle:"italic",padding:"6px 4px"}}>{relPickerPending?"Searching…":"No matching donors."}</div>
                      :relPickerResults.map(d=>(
                        <button key={d.id} disabled={relSaving} onClick={()=>linkDonor(d.id)} style={{display:"flex",justifyContent:"space-between",alignItems:"center",background:T.white,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 10px",cursor:relSaving?"not-allowed":"pointer",textAlign:"left"}}>
                          <span style={{fontSize:12,fontWeight:600,color:T.ink}}>{d.name}</span>
                          <span style={{fontSize:11,color:T.ink3}}>{fmtFull(d.total)} →</span>
                        </button>
                      ))}
                  </div>
                )}
                {relErr&&<div style={{color:T.terraText,fontSize:12}}>{relErr}</div>}
              </div>
            )}


            {/* STALE-2: the people the rail lists (lib/linkedPeople.js): the household's
                other members, then each relationship row. It said "Nobody linked
                yet" beside a household of three. */}
            {relLoading?<div style={{padding:20,textAlign:"center"}}><Spin/></div>
              :linked.length===0
                ?<div data-testid="dp-linked-people" style={{fontSize:13,color:T.ink3,fontStyle:"italic",textAlign:"center",padding:24}}>Nobody linked yet.</div>
                :<div data-testid="dp-linked-people" style={{display:"flex",flexDirection:"column",gap:8}}>
                  {linked.filter(x=>x.via==="household").map(({member:m})=>(
                    <div key={"hh:"+m.id} data-testid="dp-linked-household" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,background:T.white,border:"1px solid "+T.bg3,borderRadius:10,padding:"11px 14px"}}>
                      <div onClick={()=>onSelectRelatedDonor&&onSelectRelatedDonor(m.id)} style={{cursor:onSelectRelatedDonor?"pointer":"default",minWidth:0}}>
                        <div style={{fontSize:13,fontWeight:700,color:T.ink}}>{m.name} →</div>
                        <div style={{fontSize:11,color:T.ink3,marginTop:2}}>{fmtFull(m.total_giving)} lifetime</div>
                      </div>
                      <span style={{fontSize:11,color:T.ink3,flexShrink:0}}>In the household</span>
                    </div>
                  ))}
                  {linked.filter(x=>x.via==="relationship").map(({rel:r})=>(
                    <div key={r.id} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,background:T.white,border:"1px solid "+T.bg3,borderRadius:10,padding:"11px 14px"}}>
                      <div onClick={()=>onSelectRelatedDonor&&onSelectRelatedDonor(r.relatedDonorId)} style={{cursor:onSelectRelatedDonor?"pointer":"default",minWidth:0}}>
                        <div style={{fontSize:13,fontWeight:700,color:T.ink}}>{r.relatedDonorName} →</div>
                        <div style={{fontSize:11,color:T.ink3,marginTop:2}}>{r.side?throughWords(r):`${fmtFull(r.relatedDonorTotalGiving)} lifetime`}</div>
                      </div>
                      <div style={{display:"flex",alignItems:"center",gap:8,flexShrink:0}}>
                        {r.direction?<span data-testid="dp-rel-connect" style={{fontSize:11,color:T.ink3}}>{`${r.relationshipType==="introduced_by"?(r.direction==="newcomer"?"Introduced by":"Introduced them"):(r.direction==="newcomer"?"Guest of":"Brought as a guest")}${r.eventName?` · ${r.eventName}`:""}`}</span>
                          :isReadOnly?<Pill label={relationshipTypeLabel(DONOR_RELATIONSHIP_LABELS,r.relationshipType)}/>
                          :<select aria-label="Relationship" value={r.relationshipType} onChange={e=>retypeRelationship(r.id,e.target.value)} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:7,padding:"4px 8px",fontSize:11,color:T.ink}}>
                            {relationshipOptions(DONOR_RELATIONSHIP_LABELS,r.relationshipType).map(([v,l])=><option key={v} value={v}>{l}</option>)}
                          </select>}
                        {!isReadOnly&&<button onClick={()=>unlinkDonor(r.id)} style={{background:"transparent",border:"1px solid "+alpha(T.terracotta, "55"),borderRadius:7,padding:"4px 9px",color:T.terraText,fontSize:11,cursor:"pointer"}}>Remove</button>}
                      </div>
                    </div>
                  ))}
                </div>
            }
          </div></Modal>}
  </>;
}

export { RelatedModal };
