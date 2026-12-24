// client/src/components/TouchpointTimeline.jsx: a grant's touchpoints, newest first. Moved whole out of shared.jsx
// (REPORTS-9): only Grants draws it, and shared.jsx is downloaded by every screen's first load.
import { T, daysDiff } from "./shared";
import { displayDate } from "../../../shared/displayDate";
import { agoLabel } from "../lib/ago";

// onDelete (optional): called with the interaction after the user confirms —
// only passed where entries are actual `interactions` rows (DonorProfile);
// Grants renders grant_interactions through this too and passes nothing.
export function TouchpointTimeline({interactions,onDelete,renderActions}){
  if(!interactions?.length)return<div style={{fontSize:13,color:T.ink3,textAlign:"center",padding:"16px 0"}}>No touchpoints logged yet.</div>;
  const typeColor={call:T.greenText,email:T.greenText,meeting:T.greenText,gift:T.brassText,event:T.brassText,note:T.ink3,stewardship:T.brassText,ask:T.brassText,voice_memo:T.greenText,pledge_reminder:T.brassText};
  const typeLabel={voice_memo:"Voice Memo",pledge_reminder:"Pledge Reminder",ask:"Ask made"};
  const sorted=[...interactions].sort((a,b)=>new Date(b.date)-new Date(a.date));
  return(
    <div style={{display:"flex",flexDirection:"column",gap:0}}>
      {sorted.map((int,i)=>{
        const c=typeColor[int.type]||T.ink3;
        const dAgo=daysDiff(int.date);
        const when=agoLabel(dAgo);

        // Parse Gmail-synced email metadata
        const meta=int.metadata||(int.metadata_raw?JSON.parse(int.metadata_raw):null);
        let emailSubject=null,emailSnippet=null,direction=null;
        if(int.type==="email"&&int.note){
          const m=int.note.match(/^Subject: (.+?)(?:\n\n([\s\S]*))?$/);
          if(m){emailSubject=m[1];emailSnippet=m[2]||"";}
        }
        if(meta?.direction)direction=meta.direction;

        return(
          <div key={int.id||i} className="tp-row" style={{display:"flex",gap:12,paddingBottom:16,position:"relative"}}>
            {i<sorted.length-1&&<div style={{position:"absolute",left:12,top:26,width:2,bottom:0,background:T.bg3}}/>}
            <div style={{width:26,height:26,borderRadius:"50%",background:T.white,border:`2px solid ${c}`,flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",zIndex:1,marginTop:2}}>
              {int.type==="email"
                ?<span style={{fontSize:11,lineHeight:1,color:c}}>✉</span>
                :<div style={{width:10,height:10,borderRadius:"50%",background:c}}/>}
            </div>
            <div style={{flex:1}}>
              <div style={{display:"flex",alignItems:"center",gap:7,marginBottom:3,flexWrap:"wrap"}}>
                <span style={{fontSize:11,fontWeight:700,textTransform:"capitalize",color:c}}>{typeLabel[int.type]||int.type}</span>
                {direction&&(
                  <span style={{fontSize:10,fontWeight:700,padding:"1px 7px",borderRadius:99,
                    background:direction==="inbound"?T.wash:T.gold100,
                    color:direction==="inbound"?T.greenText:T.brassText,
                    border:"1px solid "+(direction==="inbound"?T.bg3:T.gold300)}}>
                    {direction==="inbound"?"Received":"Sent"}
                  </span>
                )}
                {meta?.gmail_message_id&&<span style={{fontSize:10,color:T.ink3,fontWeight:500}}>via Gmail</span>}
                <span style={{fontSize:11,color:T.ink3}}>{displayDate(int.date)}</span>
                <span style={{fontSize:11,color:T.ink3,opacity:0.6}}>({when})</span>
              </div>
              {emailSubject?(
                <div>
                  <div style={{fontSize:13,fontWeight:600,color:T.ink,marginBottom:2}}>{emailSubject}</div>
                  {emailSnippet&&<div style={{fontSize:12,color:T.ink3,lineHeight:1.5,overflow:"hidden",textOverflow:"ellipsis",display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical"}}>{emailSnippet}</div>}
                </div>
              ):(
                <div style={{fontSize:13,color:T.ink2,lineHeight:1.5,whiteSpace:"pre-wrap"}}>{int.note}</div>
              )}
            </div>
            {/* FIX-14 Part 2: a profile passes its Edit/Delete menu (with Undo). */}
            {renderActions&&int.id?renderActions(int):onDelete&&int.id&&(
              <button className="tp-del-btn" title="Delete this entry" aria-label="Delete this entry"
                onClick={()=>onDelete(int)}
                style={{background:"transparent",border:"none",cursor:"pointer",color:T.terraText,fontSize:14,padding:"2px 4px",alignSelf:"flex-start",flexShrink:0,lineHeight:1}}>
                ✕
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
