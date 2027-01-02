// components/profile/RailAbout.jsx (PROFILE-3): part of the donor profile, cut from DonorProfile.jsx.
import { roleWord } from "../../../../shared/viewOnly.js";   // HONEST-16 item 5: one name for a role
import { ContactExtras, RAIL, RailSection, RhythmCard } from "../ProfileRail";
import { RecordLink } from "../RecordLink";
import { householdHref } from "../../lib/appUrls";
import { linkedPeople } from "../../lib/linkedPeople";
import { ContactFlag, RoleLine, relationshipLine, throughWords } from "./profileShared";
import { Phone, T, firstNameOf, fmtFull } from "../shared";
import { isViewer } from "../../lib/viewOnly";
import { greetingName } from "../../../../shared/greeting.js";   // FIX-316
import { birthdayLabel } from "../../../../shared/birthday.js";
import { ClosenessLine, ImportRefusalsLine, statusTagItems } from "../ProfileStatus";
import { ScoreCard } from "../ScoreWhy";
import { ProfileGroups } from "../groups/GroupPickers";
import { PublicFilingBlock, RoomToGiveBlock } from "../RoomToGive";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { Figure } from "../Figure";   // CONNECT-1
import { shownTags, shownNote } from "../../lib/internalLabels";
import { WealthScoreRow } from "../WealthScore";   // WEALTH-1
import { contactLines, hasContactDetails } from "../../../../shared/contactDetails.js";   // CONTACT-1
import { TagChip } from "./TagChip";   // SAFE-EDIT-1 item 5
import { SecondEmail, SECOND_EMAIL } from "./SecondEmail";   // FIX-87 item 4
import { FieldTools } from "./FieldTools";   // DATA-1 item 4: Copy and History on a field

const ABOUT_MAX=500;
const QUIET={background:"none",border:"none",padding:0,font:"inherit",color:RAIL.dim,textDecoration:"underline",textUnderlineOffset:3,cursor:"pointer"};


// DATES-1 · ABOUT THEM: the short note read first (spouse's name, how they know
// the founder's family). Click to edit; Enter or clicking away saves, Esc
// cancels. Empty, it is a quiet invitation; read-only and empty, nothing.
function AboutThemNote({donorId,initial,isReadOnly}){
  const[text,setText]=useState(initial||"");
  const[draft,setDraft]=useState(null);
  const[err,setErr]=useState("");
  const[busy,setBusy]=useState(false);
  const ref=useRef(null);
  const cancelled=useRef(false);
  useEffect(()=>{setText(initial||"");setDraft(null);setErr("");},[donorId,initial]);
  useEffect(()=>{if(draft!==null){cancelled.current=false;if(ref.current)ref.current.focus();}},[draft!==null]);
  const save=async()=>{
    if(cancelled.current){cancelled.current=false;return;}
    if(draft===null||busy)return;
    const next=draft.trim();
    if(next===text){setDraft(null);setErr("");return;}
    if(next.length>ABOUT_MAX){setErr(`That note is ${next.length} characters. Keep it to ${ABOUT_MAX} or fewer.`);return;}
    setBusy(true);
    try{const r=await apiFetch(`/donors/${encodeURIComponent(donorId)}/about-them`,{method:"PATCH",body:JSON.stringify({aboutThem:next})});setText(r&&typeof r.aboutThem==="string"?r.aboutThem:next);setDraft(null);setErr("");}
    catch(e){setErr((e&&e.sentence)||errorMessage(e,"The note did not save."));}
    setBusy(false);
  };
  if(draft!==null)return<div data-testid="dp-about-them-edit" style={{display:"flex",flexDirection:"column",gap:4}}>
    <textarea ref={ref} data-testid="dp-about-them-input" aria-label="About them" value={draft} rows={3} maxLength={ABOUT_MAX+50}
      onChange={e=>setDraft(e.target.value)} onBlur={save}
      onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();cancelled.current=true;setDraft(null);setErr("");}else if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();save();}}}
      placeholder="Spouse's name, how they know you, anything worth knowing first."
      style={{width:"100%",boxSizing:"border-box",background:T.white,border:"1px solid "+RAIL.line,borderRadius:8,padding:"8px 10px",color:T.ink,fontSize:13,lineHeight:1.45,fontFamily:"inherit",resize:"vertical",outline:"none"}}/>
    <div style={{fontSize:11.5,color:err?T.ink:RAIL.dim}} role={err?"alert":undefined} data-testid={err?"dp-about-them-error":undefined}>{err||`${draft.trim().length} of ${ABOUT_MAX}. Enter saves, Esc cancels.`}</div>
  </div>;
  if(!text)return isReadOnly?null:<button type="button" data-testid="dp-about-them-add" onClick={()=>setDraft("")} style={{...QUIET,textAlign:"left",fontSize:12.5}}>Add a note about them</button>;
  return isReadOnly
    ?<div data-testid="dp-about-them" style={{fontSize:13,color:RAIL.text,lineHeight:1.45,whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{text}</div>
    :<button type="button" data-testid="dp-about-them" title="Click to edit" onClick={()=>setDraft(text)}
      style={{background:"none",border:"none",padding:0,margin:0,textAlign:"left",font:"inherit",fontSize:13,color:RAIL.text,lineHeight:1.45,whiteSpace:"pre-wrap",overflowWrap:"anywhere",cursor:"text"}}>{text}</button>;
}

// FIX-316 · THE SPOUSE OR PARTNER ON FILE, and how letters greet them both (shared/greeting.js, the one rule).
// Enter saves, Esc cancels. Nobody on file is a quiet link, unless a partner is already linked in Related.
function SpouseLine({donor,isReadOnly,linked}){
  const[name,setName]=useState(donor.spouseName||"");
  const[draft,setDraft]=useState(null);
  const[err,setErr]=useState("");
  const[busy,setBusy]=useState(false);
  // The page reads her again a moment after a save. That sets the name shown, and never closes a box somebody is typing in.
  useEffect(()=>{setName(donor.spouseName||"");},[donor.id,donor.spouseName]);
  useEffect(()=>{setDraft(null);setErr("");},[donor.id]);
  if(donor.kind==="organisation")return null;
  const canChange=!isReadOnly&&!isViewer();
  const close=()=>{setDraft(null);setErr("");};
  const greeted=spouseName=>greetingName({...donor,spouseName,...(spouseName===(donor.spouseName??donor.spouse_name)?donor.greetAs:null)});   // FIX-302
  const alone=greeted("");
  const willGreet=v=>{
    const as=greeted(v);
    if(!as)return"There is no first name to greet, so letters open with Hello.";
    if(as===alone)return v||/ and /.test(alone)?`Letters will greet them as ${as}.`:`Letters will greet ${as} alone.`;
    return`Letters will greet them as ${as}. Leave it empty to greet ${alone} alone.`;
  };
  const save=async()=>{
    if(draft===null||busy)return;
    const next=draft.replace(/\s+/g," ").trim();
    if(next===name){close();return;}
    setBusy(true);
    try{const r=await apiFetch(`/donors/${encodeURIComponent(donor.id)}/spouse`,{method:"PATCH",body:JSON.stringify({spouseName:next})});setName(r&&typeof r.spouseName==="string"?r.spouseName:next);close();}
    catch(e){setErr((e&&e.sentence)||errorMessage(e,"The name did not save."));}
    setBusy(false);
  };
  if(draft!==null)return<div data-testid="dp-spouse-edit" style={{display:"flex",flexDirection:"column",gap:6}}>
    <label style={{display:"flex",flexDirection:"column",gap:4,fontSize:12,color:RAIL.dim}}>Spouse or partner
      <input autoFocus data-testid="dp-spouse-input" value={draft} maxLength={200} aria-describedby="dp-spouse-says"
        onChange={e=>{setDraft(e.target.value);setErr("");}}
        onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();close();}else if(e.key==="Enter"){e.preventDefault();save();}}}
        style={{width:"100%",boxSizing:"border-box",background:T.white,border:"1px solid "+RAIL.line,borderRadius:8,padding:"8px 10px",color:T.ink,fontSize:13,fontFamily:"inherit",outline:"none"}}/></label>
    <div id="dp-spouse-says" data-testid="dp-spouse-says" role={err?"alert":undefined} style={{fontSize:12,color:err?RAIL.strong:RAIL.dim,lineHeight:1.45}}>{err||willGreet(draft.trim())}</div>
    <div style={{display:"flex",gap:14,fontSize:12.5}}>
      <button type="button" data-testid="dp-spouse-save" disabled={busy} onClick={save} style={{...QUIET,color:RAIL.strong,fontWeight:700}}>{busy?"Saving…":"Save"}</button>
      <button type="button" data-testid="dp-spouse-cancel" onClick={close} style={QUIET}>Cancel</button></div>
  </div>;
  if(!name)return !canChange||linked?null:<button type="button" data-testid="dp-spouse-add" onClick={()=>setDraft("")} style={{...QUIET,textAlign:"left",fontSize:12.5}}>Add a spouse or partner</button>;
  return<div data-testid="dp-spouse" style={{fontSize:13,color:RAIL.text,lineHeight:1.45}}><FieldTools under donorId={donor.id} field="spouse_name" text={name}>
    <div style={{display:"flex",justifyContent:"space-between",gap:10}}>
      <span style={{minWidth:0,overflowWrap:"anywhere"}}><span style={{color:RAIL.dim}}>Spouse or partner </span>{name}</span>
      {canChange&&<button type="button" data-testid="dp-spouse-change" aria-label="Change the spouse or partner" onClick={()=>setDraft(name)} style={{...QUIET,fontSize:12.5,flexShrink:0}}>Change</button>}
    </div>
    <div data-testid="dp-spouse-greets" style={{fontSize:12,color:RAIL.dim}}>{greeted(name)?`Letters greet them as ${greeted(name)}.`:"There is no first name to greet, so letters open with Hello."}</div>
  </FieldTools></div>;
}

function RailAboutSections({setRelPickerOpen,noGifts,R,aboutStatusTags,canMajorGifts,contactPerson,donor,handleReassign,household,isAdmin,isReadOnly,isTeam,onSelectRelatedDonor,orgTeam,publicFiling,railData,reassignId,reassignLoading,relationships,broughtIn,givesThrough,scores,setConvoOpen,setReassignId,setRelatedOpen,setShowReassign,showReassign,status,onEdit}){
  const cx=(railData&&railData.contact)||{};
  const wealth=railData&&railData.wealth;   // WEALTH-1: the rail carries it only for someone who may see it
  // CONTACT-1: the person's own columns answer first (address, second email,
  // mobile included), so the section is there before the rail read lands and
  // when it fails; the read adds its preferences and flags.
  const lines=contactLines(donor);
  const hasContact=hasContactDetails(donor,cx,contactPerson);
  const cxShown={...cx,address:cx.address||lines.address,addressBad:cx.address?cx.addressBad:donor.addressUnmailable===true};
  return <>
              {/* PROFILE-2 · 4 HOUSEHOLD AND RELATED: the household and the people and
                  organisations linked to them, each opening its profile. Manage
                  opens the full Related editor (link, retype, unlink with Undo). */}
              {/* PROFILE-3: drawn only when someone is linked; "Link someone" / "+ Link another" is in About. */}
              {(household||relationships.length>0)&&<RailSection title="Household and related" testid="dp-rail-related"
                actionNode={<button type="button" data-testid="dp-rail-related-manage" onClick={()=>setRelatedOpen(true)} style={{background:"none",border:"none",padding:0,color:RAIL.dim,fontSize:12,fontWeight:600,letterSpacing:0,textTransform:"none",cursor:"pointer",fontFamily:"inherit",textDecoration:"underline"}}>{household||relationships.length?"Manage":"Add"}</button>}>
                {/* TRUTH-5: on an organisation, what was given through it (soft credit), never the linked people's lifetimes */}
                {(relationships.find(r=>r.throughSummary)||{}).throughSummary&&<div data-testid="dp-rail-through-summary" title={relationships.find(r=>r.throughSummary).throughSummary.definition} style={{fontSize:12.5,color:RAIL.dim,marginBottom:6}}>{`${relationships.find(r=>r.throughSummary).throughSummary.sentence}.`}</div>}
                {household&&<div style={{fontSize:13,marginBottom:6}}><RecordLink to={householdHref(household.id)} data-record-link="household" style={{color:RAIL.text,fontWeight:700,textDecoration:"underline dotted"}}>{household.name}</RecordLink></div>}
                {/* STALE-2: the one list of linked people (lib/linkedPeople.js), as Household and related shows it. */}
                {linkedPeople({household,relationships,donorId:donor.id}).map(x=>x.via==="household"?(m=>(<button key={"hh:"+m.id} type="button" onClick={()=>onSelectRelatedDonor&&onSelectRelatedDonor(m.id)} style={{display:"block",background:"none",border:"none",padding:"4px 0",color:RAIL.text,fontSize:13,cursor:"pointer",textAlign:"left",fontFamily:"inherit"}}>{m.name}{m.deceased?(m.died_words?` (died ${m.died_words})`:" (died)"):""} <span style={{color:RAIL.dim}}>· household</span></button>))(x.member):(r=>(<button key={r.id} type="button" data-testid="dp-rail-related-row" onClick={()=>onSelectRelatedDonor&&onSelectRelatedDonor(r.relatedDonorId)} style={{display:"block",background:"none",border:"none",padding:"4px 0",color:RAIL.text,fontSize:13,cursor:"pointer",textAlign:"left",fontFamily:"inherit"}}>{relationshipLine(r)}{r.side&&<span data-testid="dp-rail-through" style={{color:RAIL.dim}}>{` · ${throughWords(r)}`}</span>}</button>))(x.rel))}
                {/* CONNECT-1: the connector's credit, one line under their links; each number opens its rows (shared/numbers/broughtIn.js) */}
                {broughtIn&&<div data-testid="dp-rail-brought-in" style={{fontSize:12.5,color:RAIL.dim,marginTop:6}}>{"Brought in "}<Figure variant="inline" kind="count" value={broughtIn.people} label="People brought in" definition={broughtIn.peopleDefinition} source={broughtIn.peopleSource}/>{` ${broughtIn.people===1?"person":"people"} · `}<Figure variant="inline" kind="money" whole value={broughtIn.value} label="Given since they came in" definition={broughtIn.giftsDefinition} source={broughtIn.giftsSource}/>{" given since"}</div>}
              </RailSection>}
              {/* NUMBERS-8 item 2 (W-1125-Finance-37): what this person gives through an organisation, from the soft
                  credit on its gifts (shared/numbers/softThrough.js givesThroughOf), the same figure the organisation
                  shows beside their name. Each amount opens its gifts; each name opens the organisation. */}
              {givesThrough&&<RailSection title={givesThrough.title} testid={givesThrough.org?"dp-rail-given-through":"dp-rail-gives-through"}>
                {givesThrough.rows.map(g=>(
                  <div key={g.id} data-testid="dp-rail-gives-through-row" style={{display:"flex",justifyContent:"space-between",gap:8,padding:"4px 0",fontSize:13,color:RAIL.text}}>
                    <button type="button" onClick={()=>onSelectRelatedDonor&&onSelectRelatedDonor(g.id)} style={{background:"none",border:"none",padding:0,color:RAIL.text,fontSize:13,cursor:"pointer",textAlign:"left",fontFamily:"inherit",textDecoration:"underline dotted"}}>{g.name}</button>
                    <span style={{whiteSpace:"nowrap"}}><Figure variant="inline" kind="money" value={g.cents/100} label={givesThrough.org?`${g.name}, given through ${donor.name}`:`Given through ${g.name}`} definition={givesThrough.definition} source={g.source}/></span>
                  </div>))}
                {/* NUMBERS-9 item 5: how each was credited (an Owner link or a soft credit), so it never reads as their own giving */}
                {givesThrough.rows.some(g=>g.howWords)&&<div data-testid="dp-rail-gives-through-how" style={{fontSize:12,color:RAIL.dim,lineHeight:1.45}}>{givesThrough.rows.filter(g=>g.howWords).map(g=>`${g.name}: ${g.howWords}`).join(". ")}.</div>}
                <div style={{fontSize:12,color:RAIL.dim,marginTop:4,lineHeight:1.45}}>{givesThrough.definition}</div>
              </RailSection>}
              {/* NUMBERS-9 item 5 (W-1125-Finance-37, repeat): linked to an organization as an employee (works at),
                  nothing of its giving is theirs (NUMBERS-10: a program officer is credited, softThrough.js). Said by name, so an empty Giving tab is not read as a fault. */}
              {!givesThrough&&(relationships||[]).some(r=>r.creditsNothing)&&<RailSection title="Gives through" testid="dp-rail-not-through">
                {(relationships||[]).filter(r=>r.creditsNothing).map(r=>(
                  <div key={r.id} data-testid="dp-rail-not-through-row" style={{fontSize:12.5,color:RAIL.dim,lineHeight:1.5,padding:"2px 0"}}>
                    {`${r.relatedDonorName}'s gifts are its own: nothing is credited to ${donor.name}. Link them as Owner or program officer (gives through it), or add a soft credit on a gift, to credit them.`}
                  </div>))}
              </RailSection>}
              {/* PROFILE-2 · 5 ABOUT: donor since and roles, the owner, the giving
                  pattern, how to reach them, and the tags the header did not show. */}
              <RailSection title="About" testid="dp-rail-about">
                <div style={{display:"flex",flexDirection:"column",gap:6}}>
                  <AboutThemNote donorId={donor.id} initial={donor.aboutThem||""} isReadOnly={isReadOnly}/>
                  <SpouseLine donor={donor} isReadOnly={isReadOnly} linked={(relationships||[]).some(r=>r.relationshipType==="spouse"||r.relationshipType==="partner")}/>
                  <RoleLine donor={donor} isReadOnly={isReadOnly} noGifts={noGifts} birthday={donor.birthday?birthdayLabel(donor.birthday.month,donor.birthday.day,donor.birthday.year):""}/>
                  {donor.sourceRecurring&&(
                <div data-testid="donor-source-recurring"
                  style={{fontSize:12,color:T.ink3,fontWeight:600,marginTop:3,lineHeight:1.4}}>
                  {donor.sourceRecurring.phrase}
                  {donor.sourceRecurring.confidence==="inferred"&&!donor.sourceRecurring.confirmed
                    ?<span style={{fontWeight:400}}> · nobody has confirmed it</span>:null}
                </div>
              )}
                  {donor.importedSustainer&&<span title={`Sustainer history from import, with no payment authorization here yet${donor.importedSustainerAmount?` (was $${donor.importedSustainerAmount}/mo)`:""}. Send a reconnect link from Fundraising → Recurring.`} style={{fontSize:10,fontWeight:800,padding:"3px 9px",borderRadius:99,background:T.wash,color:T.greenText,border:`1px solid ${T.bg3}`}}>Sustainer · not reconnected</span>}
                  {(aboutStatusTags.tags.length>0||shownTags(donor.tags).length>0)&&<div data-testid="dp-about-tags" style={{display:"flex",gap:6,flexWrap:"wrap",marginTop:4}}>{statusTagItems(aboutStatusTags)}{shownTags(donor.tags).map(t=><TagChip key={"t:"+t} tag={t} donor={donor} isReadOnly={isReadOnly}/>)}</div>}
                  {/* the giving pattern, in plain words, each fact opening its rows (was the Giving rhythm card, which could say "No pattern yet" beside it) */}
                  {/* FIX-88 item 3: on an empty record too, so the profile says the word the list and the filter say */}
                  {status&&(status.closeness||status.meetingSet)&&<div data-testid="dp-about-pattern"><ClosenessLine status={status}/></div>}
                  {donor.drift&&<div style={{fontSize:11.5,color:T.brassText,fontWeight:600,marginTop:3,lineHeight:1.4}}>{donor.drift.reason}</div>}
                  <ImportRefusalsLine status={status}/>
                  {/* PROFILE-3 · the quiet ways to fill an empty record: the sections they
                      would fill are not drawn while there is nothing in them. */}
                  {/* MENU-1: the link button is always drawn (not only on a record with
                      no links), so a second link, a business they give through, is findable. */}
                  {!isReadOnly&&<div data-testid="dp-about-add" style={{display:"flex",gap:16,flexWrap:"wrap",marginTop:4,fontSize:12.5}}>
                    <button type="button" data-testid="dp-about-link" onClick={()=>{setRelatedOpen(true);setRelPickerOpen&&setRelPickerOpen(true);}} style={QUIET}>{household||relationships.length?"+ Link another":"Link someone"}</button>
                  </div>}
                  {!isReadOnly&&<ProfileGroups donorId={donor.id} isReadOnly={isReadOnly}>{(chips,addCtl)=>!chips.length&&addCtl?<div data-testid="dp-about-group" style={{fontSize:12.5}}>{addCtl}</div>:null}</ProfileGroups>}
                </div>
              </RailSection>
              <RhythmCard rhythm={R.rhythm} deceased={donor.deceased}/>
          {(donor.assignedToName||(isAdmin&&isTeam))&&<RailSection title="Relationship owner" testid="dp-rail-owner"
            actionNode={isAdmin&&isTeam&&donor.assignedToName&&<button onClick={()=>setShowReassign(v=>!v)}
              style={{background:"none",border:"none",padding:0,color:RAIL.dim,fontSize:12,fontWeight:600,letterSpacing:0,textTransform:"none",cursor:"pointer",fontFamily:"inherit"}}>{showReassign?"Cancel":(donor.assignedToName?"Reassign":"Assign")}</button>}>
            <div>
              {donor.assignedToName?<div style={{display:"flex",alignItems:"center",gap:10}}>
                <div style={{width:32,height:32,borderRadius:"50%",background:RAIL.line,display:"flex",alignItems:"center",justifyContent:"center",fontSize:13,fontWeight:800,color:RAIL.text,flexShrink:0}}>{(donor.assignedToName||"?")[0]}</div>
                {/* BUILD-88a A.4 — a colleague is a FIRST NAME here too. */}
                <div style={{flex:1,fontSize:13,fontWeight:700,color:RAIL.strong}}>{firstNameOf(donor.assignedToName)}</div>
              </div>
              :<button type="button" data-testid="dp-owner-assign" onClick={()=>setShowReassign(v=>!v)} style={QUIET}>{showReassign?"Cancel":"Assign"}</button>}
              {showReassign&&isAdmin&&isTeam&&<div style={{marginTop:10,display:"flex",flexDirection:"column",gap:8}}>
                <select value={reassignId} onChange={e=>setReassignId(e.target.value)} style={{width:"100%",background:T.white,border:"1px solid "+RAIL.line,borderRadius:8,padding:"8px 10px",color:RAIL.text,fontSize:12,outline:"none",cursor:"pointer"}}>
                  <option value="">Select team member…</option>
                  {orgTeam.map(u=><option key={u.id} value={u.id}>{u.name} ({roleWord(u.role)})</option>)}
                </select>
                <button onClick={handleReassign} disabled={reassignLoading||!reassignId} style={{background:reassignId?T.greenDk:RAIL.line,border:"none",borderRadius:8,padding:"8px",color:reassignId?T.onFill:RAIL.dim,fontSize:12,fontWeight:700,cursor:reassignId?"pointer":"not-allowed"}}>
                  {reassignLoading?"Saving…":"Confirm reassignment"}
                </button>
              </div>}
            </div>
          </RailSection>}
          {/* FIX-8 Part B.1 — CONTACT MOVES TO THE TOP OF THE RAIL. The
              email lived in the header's name row, competing with the name
              for the first read, while this section, which already held the
              email, the phone, the named contact and an honest empty state,
              sat below the stage picker and the quick actions. Nothing here
              is new: the section is the one that already existed, moved to
              where somebody looks when they are about to pick up the phone. */}
          {/* CONTACT-1: always drawn. With nothing to reach them by, it says so
              and offers Add (the Edit record dialog) instead of vanishing. */}
          <RailSection title="Contact" testid="dp-rail-contact">
            {!hasContact&&<div data-testid="dp-contact-empty" style={{fontSize:12.5,color:RAIL.dim,marginBottom:wealth?8:0}}>
              {"No contact details yet"}{!isReadOnly&&onEdit&&<>{" · "}<button type="button" data-testid="dp-contact-add" onClick={onEdit} style={QUIET}>Add</button></>}
            </div>}
            <dl style={{display:"grid",gridTemplateColumns:"104px 1fr",gap:"7px 10px",fontSize:12.5,margin:0}}>
              {contactPerson&&<><dt style={{color:RAIL.dim}}>Contact</dt><dd style={{margin:0,overflowWrap:"anywhere"}}>{contactPerson}</dd></>}
              {donor.email&&<><dt style={{color:RAIL.dim}}>Email</dt><dd style={{margin:0,overflowWrap:"anywhere"}}><FieldTools donorId={donor.id} field="email" text={donor.email}>{donor.email}<ContactFlag flags={donor.contact_flags} field="email"/></FieldTools></dd></>}
              {lines.email2&&<><dt style={{color:RAIL.dim}}>{donor.email?SECOND_EMAIL:"Email"}</dt><dd data-testid="dp-rail-email2" style={{margin:0,overflowWrap:"anywhere"}}><FieldTools donorId={donor.id} field="email2" text={lines.email2}>{lines.email2}</FieldTools><SecondEmail donorId={donor.id} isReadOnly={isReadOnly} dim={RAIL.dim} button={QUIET}/></dd></>}
              {donor.phone&&<><dt style={{color:RAIL.dim}}>Phone</dt><dd style={{margin:0}}><FieldTools donorId={donor.id} field="phone" text={donor.phone}><Phone value={donor.phone} bad={donor.phone_unreachable===true} badWhy={donor.phone_unreachable_reason||undefined}/><ContactFlag flags={donor.contact_flags} field="phone"/></FieldTools>{donor.phone_unreachable===true&&<span style={{display:"block",fontSize:11.5,color:RAIL.dim}}>Marked wrong. Never dialed or texted from Steward.</span>}</dd></>}
              {lines.mobile&&<><dt style={{color:RAIL.dim}}>Mobile</dt><dd data-testid="dp-rail-mobile" style={{margin:0}}><FieldTools donorId={donor.id} field="mobile" text={lines.mobile}><Phone value={lines.mobile}/></FieldTools></dd></>}
              {/* PROFILE-1 (header): the birthday is under the name and in Coming
                  up; a monthly plan is the Recurring card. */}
              <ContactExtras contact={cxShown} donorId={donor&&donor.id} isReadOnly={isReadOnly}
                afterAddress={wealth&&donor&&donor.id?<WealthScoreRow donorId={donor.id} initial={wealth} isReadOnly={isReadOnly} dtStyle={{color:RAIL.dim}}/>:null}/>
            </dl>
          </RailSection>
              {/* PROFILE-2 · 6 ENGAGEMENT: one word and the facts behind it. */}
              {/* PROFILE-2 · 6 ENGAGEMENT: ENGAGE-1's card says the word (Warm,
                  Nothing logged yet) and the facts; Room to give sits in it. */}
              {/* PROFILE-3: with nothing logged there is no engagement to say, so the
                  card is not drawn ("Nothing logged yet" was the start card's job). */}
              {scores&&scores.noHistory
                ?null
                :<div data-testid="dp-rail-engagement" style={{paddingBottom:16}}>
              {/* ENGAGE-1 — how close they are, and how much they give. Inside
                  the Next step panel: no new layout. */}
              <ScoreCard donorId={donor.id} scores={scores} onLog={isReadOnly?null:()=>setConvoOpen(true)}>
                {canMajorGifts&&<RoomToGiveBlock donorId={donor.id} isReadOnly={isReadOnly}/>}
                {canMajorGifts&&donor.kind==="organisation"&&<PublicFilingBlock data={publicFiling}/>}
              </ScoreCard>
              </div>}
  </>;
}

export { RailAboutSections };
