import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { FileWaiting, WAITING_HREF } from "../import/FileWaiting";   // FIX-260
import { PledgesPaid } from "../import/PledgePays.jsx";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { urlParam } from "../../lib/appUrls";
import { T, SectionLabel, Modal } from "../shared";
import { MoveReport } from "../MoveIn";
import { displayDateShort } from "../../../../shared/displayDate";
import ImportGiftLine from "../ImportGiftLine";
import ImportUndo from "../ImportUndo";
import { fmtCount, fmtMoney } from "./importsWords";
import { ImportReceiptExtras } from "./ImportReceiptExtras";   // DATA-1 items 2 and 3
import { displayOrgDate, displayOrgDateShort } from "../../lib/orgDay";
import { orgTodayCivil } from "../../lib/orgToday";   // POLISH-14 item 2: the org's day, with the year only when it isn't this year
import { windowWords } from "../../../../shared/importUndo.js";   // POLISH-15 item 5: the window's length, from its one place
import { useAtlasScreen } from "../../lib/atlasScreen";   // ATLAS-14: the receipt open is the import Atlas fixes
import { useChanged } from "../../lib/changes";
import { openAtlas } from "../TellStewardOpen";

export { VerificationSheets } from "../import/VerificationSheets";   // MIGRATE-1
export function ImportsHistory(){
  const navigate=useNavigate();
  const [rows,setRows]=useState(null);
  const [err,setErr]=useState("");
  const [open,setOpen]=useState(null);
  useAtlasScreen(open&&open.id?{page:"import",importId:open.id}:{},[open&&open.id]);
  // ATLAS-14: a fix Atlas made to this import (its set-aside rows) shows on the open receipt at once.
  // FIX-95: and what an undo just said stays on it. Its own change is one of these, and the receipt read again has no such sentence.
  useChanged(["import","gift"],()=>{ if(open&&open.id&&!open.loading) apiFetch("/imports/"+open.id).then(r=>{ if(r&&r.import) setOpen(o=>o&&o.id===r.import.id?{...r.import,undoneSentence:o.undoneSentence,justUndone:o.justUndone}:o); }).catch(()=>{}); });
  const [moveReportId,setMoveReportId]=useState(null);   // TRANS-1 Part 3
  const [showArchived,setShowArchived]=useState(false);   // POLISH-9
  // POLISH-9: Archive takes an import from before the checks off the main rows; the list answers at once.
  const archive=async(id,archived)=>{
    try{ await apiFetch(`/imports/${id}/archive`,{method:"POST",body:JSON.stringify({archived})}); setRows(rs=>(rs||[]).map(r=>r.id===id?{...r,archived}:r)); }
    catch(e){ setErr(errorMessage(e,"Could not archive that import.")); }
  };
  useEffect(()=>{
    apiFetch("/imports").then(r=>setRows(Array.isArray(r.imports)?r.imports:[]))
      .catch(e=>{setRows([]);setErr(errorMessage(e,"Could not load your import history."));});
  },[]);
  const openOne=async(id)=>{
    setOpen({loading:true});
    try{ const r=await apiFetch("/imports/"+id); setOpen(r.import||null); }
    catch(e){ setOpen(null); setErr(errorMessage(e,"Could not open that import.")); }
  };
  // SEARCH-2: ⌘K opens Settings on one import (?import=<id>).
  useEffect(()=>{ const id=urlParam("settings","import"); if(id)openOne(id); },[]);  // eslint-disable-line react-hooks/exhaustive-deps
  const th={fontSize:10.5,fontWeight:700,color:T.ink3,textAlign:"left",padding:"0 12px 8px 0"};
  const td={fontSize:13,color:T.ink,padding:"10px 12px 10px 0",borderTop:"1px solid "+T.bg3,verticalAlign:"top"};
  return (
    <div style={{background:T.bgCard,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"}}>
      <SectionLabel>Imports</SectionLabel>
      {moveReportId&&<MoveReport importId={moveReportId} onClose={()=>setMoveReportId(null)}/>}
      <div style={{fontSize:13,color:T.ink3,marginBottom:16,lineHeight:1.6,maxWidth:560}}>
        Every file you have loaded, newest first. Open one to see the receipt exactly as it read when it committed. Undo removes everything this import added. {/* POLISH-15 item 5 */}<span data-testid="imports-window-lengths">An import can be undone for {windowWords("sheet")} after it is imported (a bank deposit for {windowWords("deposit")}); each row says its date, in your organization's time zone.</span>
      </div>
      {err&&<div style={{fontSize:12.5,color:T.terraText,marginBottom:12}}>{err}</div>}
      {rows===null&&<div style={{fontSize:13,color:T.ink3}}>Loading…</div>}
      {rows&&rows.length===0&&<div data-testid="imports-empty" style={{fontSize:13,color:T.ink3}}>No imports yet. Each file you load will appear here with its name, what it brought in, and until when you can undo it.</div>}
      {rows&&rows.length>0&&(
        <div style={{overflowX:"auto"}}>
          <table data-testid="imports-table" style={{borderCollapse:"collapse",width:"100%",minWidth:640}}>
            <thead><tr>
              <th style={th}>Name</th><th style={th}>Date</th><th style={th}>Who</th>
              <th style={{...th,textAlign:"right"}}>Rows in</th>
              <th style={{...th,textAlign:"right"}}>Gifts created</th>
              <th style={{...th,textAlign:"right"}}>Dollars in</th>
            </tr></thead>
            <tbody>
              {rows.filter(r=>showArchived||!r.archived).map(r=>(
                <tr key={r.id} data-testid="imports-row" data-archived={r.archived?"1":"0"}>
                  <td style={td}>
                    <button onClick={()=>(r.state==="in_progress"||r.state==="failed")?null:openOne(r.id)} data-testid="imports-open"
                      style={{background:"none",border:"none",padding:0,font:"inherit",fontWeight:700,color:T.greenText,cursor:"pointer",textAlign:"left"}}>
                      {r.name}
                    </button>
                    {r.reconciled===false&&r.state!=="undone"&&<div style={{fontSize:11.5,color:T.terraText,marginTop:2}}>Does not reconcile, open for the finding.</div>}
                    {r.beforeChecks&&<div data-testid="imports-before-checks" style={{fontSize:11.5,color:T.ink3,marginTop:2}}>{r.beforeChecks}{" · "}
                      <button type="button" data-testid="imports-archive" onClick={()=>archive(r.id,!r.archived)}
                        style={{background:"none",border:"none",padding:0,font:"inherit",color:T.greenText,textDecoration:"underline",cursor:"pointer"}}>{r.archived?"Unarchive":"Archive"}</button></div>}
                    {/* FIX-52: a spreadsheet import still being written, or one rolled back */}
                    {(r.state==="in_progress"||r.state==="failed")&&<div data-testid="imports-state" style={{fontSize:11.5,color:r.state==="failed"?T.terraText:T.greenText,marginTop:2}}>{r.sentence}</div>}
                    {r.state==="undone"&&<div data-testid="imports-undone" style={{fontSize:11.5,color:T.ink3,marginTop:2}}>Undone{r.reversedAt?` ${displayOrgDateShort(r.reversedAt, orgTodayCivil())}`:""}{r.undoWindow?` (undo was open for ${r.undoWindow} from the import).`:"."}</div>}
                    {/* POLISH-11 item 5: what Undo can still do, on the row itself */}
                    {r.state==="done"&&<div data-testid="imports-undo-window" style={{fontSize:11.5,color:T.ink3,marginTop:2}}>
                      {r.undoSentence?r.undoSentence
                        :r.canUndo&&r.undoUntil?`Undo available until ${displayOrgDateShort(r.undoUntil, orgTodayCivil())}.`
                        :r.undoUntil?`Undo window closed ${displayOrgDateShort(r.undoUntil, orgTodayCivil())}.`:"This kind of file is not undone as a whole; open it to see what it changed."}</div>}
                    {/* BUILD-88a A.7 — a run made before funds and payment
                        methods were written says so, and says what to do. */}
                    {(r.notices||[]).map((n,i)=>(
                      <div key={i} data-testid="imports-notice" style={{fontSize:11.5,color:T.ink3,marginTop:2}}>{n}</div>
                    ))}
                    {/* TRANS-1 — a named import says where the file came from,
                        and opens its Move Report where it has one. */}
                    {r.migrationSource&&(
                      <div data-testid="imports-source" style={{fontSize:11.5,color:T.ink3,marginTop:2}}>
                        From {r.migrationSource}
                      </div>
                    )}
                    {/* FIX-37: what she answered about thanking the last 30 days. */}
                    {r.thanks&&(
                      <div data-testid="imports-thanks" style={{fontSize:11.5,color:T.ink3,marginTop:2}}>{r.thanks}</div>
                    )}
                    {r.hasMoveReport&&(
                      <button onClick={()=>setMoveReportId(r.id)} data-testid="imports-move-report"
                        style={{background:"none",border:"none",padding:0,marginTop:3,font:"inherit",
                                fontSize:11.5,color:T.greenText,textDecoration:"underline",cursor:"pointer"}}>
                        Move Report
                      </button>
                    )}
                  </td>
                  <td style={td}>{r.committedOn?displayDateShort(r.committedOn, orgTodayCivil()):""}</td>
                  <td style={td}>{r.by||"Not recorded"}</td>
                  <td style={{...td,textAlign:"right"}}>{fmtCount(r.peopleSentence?(r.peopleRowsIn??(r.donorsCreated+(r.peopleMatched||0))):r.rowsIn)}</td>
                  <td style={{...td,textAlign:"right"}}>{fmtCount(r.giftsCreated)}</td>
                  {/* FIX-58: what came in as gifts, and what is pledged: never one sum */}
                  <td data-testid="imports-dollars" style={{...td,textAlign:"right"}}>{r.dollarsInWords||fmtMoney(r.dollarsIn)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.some(r=>r.archived)&&<button type="button" data-testid="imports-show-archived" onClick={()=>setShowArchived(v=>!v)}
            style={{background:"none",border:"none",padding:"10px 0 0",font:"inherit",fontSize:12.5,color:T.greenText,cursor:"pointer"}}>
            {showArchived?"Hide archived":`Show archived (${rows.filter(r=>r.archived).length})`}</button>}
        </div>
      )}
      {open&&(
        <Modal onClose={()=>setOpen(null)} width={620}
               title={open.loading?"Opening…":open.name}
               subtitle={open.loading?"":`${open.sourceFilename||"a file"} · ${open.by||"unknown"}`}>
          {open.loading?<div style={{fontSize:13,color:T.ink3}}>Loading…</div>:(
            <div data-testid="import-receipt">
              <div style={{display:"flex",gap:24,flexWrap:"wrap",marginBottom:16}}>
                <div><div style={{fontSize:10.5,fontWeight:700,color:T.ink3}}>{/* FIX-55: a contacts file adds people, not donors */}People added</div><div style={{fontSize:26,fontFamily:"var(--font-serif)",fontWeight:700,color:T.ink}}>{fmtCount(open.donorsCreated)}</div></div>
                {open.peopleFromTrash>0&&<div data-testid="import-receipt-from-trash"><div style={{fontSize:10.5,fontWeight:700,color:T.ink3}}>{/* SAFE-2 item 6 */}Brought back from the trash</div><div style={{fontSize:26,fontFamily:"var(--font-serif)",fontWeight:700,color:T.ink}}>{fmtCount(open.peopleFromTrash)}</div></div>}
                <div><div style={{fontSize:10.5,fontWeight:700,color:T.ink3}}>Gifts</div><div style={{fontSize:26,fontFamily:"var(--font-serif)",fontWeight:700,color:T.ink}}>{fmtCount(open.giftLine?open.giftLine.rows:open.giftsCreated)}</div></div>
                <div><div style={{fontSize:10.5,fontWeight:700,color:T.ink3}}>Given</div><div style={{fontSize:26,fontFamily:"var(--font-serif)",fontWeight:700,color:T.ink}}>{fmtMoney(open.dollarsGiven??open.dollarsCreated)}</div></div>
                {open.dollarsPledged>0&&<div><div style={{fontSize:10.5,fontWeight:700,color:T.ink3}}>Pledged</div><div style={{fontSize:26,fontFamily:"var(--font-serif)",fontWeight:700,color:T.ink}}>{fmtMoney(open.dollarsPledged)}</div></div>}
              </div>
              <FileWaiting waiting={open.waiting} go={()=>{setOpen(null);navigate(WAITING_HREF);}} style={{margin:"0 0 14px"}}/>
              {/* FIX-58: one accounting, each part opening its rows */}
              {open.giftLine&&<ImportGiftLine line={open.giftLine} importId={open.id} style={{marginBottom:12}}/>}
              {open.pledgesPaidSentence&&<div data-testid="import-receipt-pledges" style={{fontSize:12.5,color:T.ink,marginBottom:12}}><PledgesPaid sentence={open.pledgesPaidSentence} rows={open.pledgesPaidRows}/></div>}
              {/* HARDEN-1: a file of people is counted in people, never "0 rows in the file" */}
              {/* IMPORT-7: a spreadsheet's receipt says each sheet's rows, each count named */}
              {open.spousesSentence&&<div data-testid="import-receipt-spouses" style={{fontSize:12.5,color:T.ink,marginBottom:12}}>{open.spousesSentence}</div>}{/* FIX-316 */}
              {/* MONEY-4: the receipt foots in rows AND dollars, from the same footing the Imports list's flag reads (server/imports/footing.js). */}
              {open.footing&&!open.peopleSentence&&<div data-testid="import-receipt-footing" style={{fontSize:12.5,color:open.footing.balanced?T.ink3:T.terraText,marginBottom:12}}>
                <div data-testid="import-receipt-footing-rows">{open.footing.rowsSentence}</div>
                {open.footing.fileTotalSentence&&<div data-testid="import-receipt-file-total">{open.footing.fileTotalSentence}</div>}
                {open.footing.dollarsSentence&&<div data-testid="import-receipt-footing-dollars" style={{fontWeight:700}}>{open.footing.dollarsSentence}</div>}
                {open.footing.dollars&&open.footing.dollars.moneySentence&&<div data-testid="import-receipt-footing-money">{open.footing.dollars.moneySentence}.</div>}
                {/* ATLAS-14: Atlas proposes a fix for each set-aside row it can read again; nothing is written before Approve */}
                {open.footing.rows&&open.footing.rows.setAside>(open.waiting?open.waiting.count:0)&&!open.reversedAt&&<button type="button" data-testid="import-receipt-ask-atlas" onClick={()=>openAtlas(null,{text:"Fix the set-aside rows",send:true})}
                  style={{background:"none",border:"none",padding:0,marginTop:4,font:"inherit",color:T.greenText,textDecoration:"underline",cursor:"pointer"}}>Ask Atlas which set-aside rows it can fix</button>}
              </div>}
              {open.sheetRows&&open.sheetRows.sheets.length ? <div data-testid="import-receipt-balance" style={{fontSize:12.5,color:T.ink3,marginBottom:12}}>
                {open.sheetRows.sheets.map(x=><div key={x.sheet} data-testid="import-receipt-sheet">{String(x.sentence||"").replace(/ [✓✗]$/,"")}</div>)}
                {open.sheetRows.file.sentence&&<div style={{fontWeight:700}}>{String(open.sheetRows.file.sentence).replace(/ [✓✗]$/,"")}</div>}
              </div> : (open.footing&&!open.peopleSentence)||open.beforeChecks ? null :
              open.peopleSentence ? <div data-testid="import-receipt-balance" style={{fontSize:12.5,color:T.ink3,marginBottom:12}}>{open.peopleSentence}</div> :
              <div data-testid="import-receipt-balance" style={{fontSize:12.5,color:open.reconciled?T.ink3:T.terraText,marginBottom:12}}>
                {fmtCount(open.rowsIn)} gift rows in the file = {fmtCount(open.giftsCreated)} {open.pledgesCreated?"gifts":"written"}{open.pledgesCreated?<> + {fmtCount(open.pledgesCreated)} pledges</>:null} + {fmtCount(open.rowsSetAside)} set aside + {fmtCount(open.rowsErrored)} errored {open.reconciled?"✓":"✗"}
              </div>}
              {open.pledgesCreated>0&&(
                <div style={{fontSize:12.5,color:T.ink3,marginBottom:12}}>
                  {fmtMoney(open.dollarsIn)} in the file = {fmtMoney(open.dollarsCreated)} in gifts + {fmtMoney(open.pledgeDollarsCreated)} in pledges (every year of each pledge, so more than a total row that counts one year), plus anything set aside.
                </div>
              )}
              {(open.notices||[]).map((n,i)=>(
                <div key={`n${i}`} data-testid="import-receipt-notice" style={{fontSize:12.5,color:T.ink3,background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"8px 10px",marginBottom:8}}>{n}</div>
              ))}
              {open.beforeChecks&&<div data-testid="import-receipt-before-checks" style={{fontSize:12.5,color:T.ink3,marginBottom:12}}>{open.beforeChecks}. Steward did not yet foot imports then, so this receipt has no rows-and-dollars check.</div>}
              {(open.findings||[]).map((f,i)=>(
                <div key={i} data-testid="import-finding" style={{fontSize:12.5,color:T.terraText,background:T.terra100,border:"1px solid "+T.terra200,borderRadius:8,padding:"8px 10px",marginBottom:8}}>{f}</div>
              ))}
              {open.summary&&open.summary.leadSentence&&(
                <div style={{fontSize:14,color:T.ink,lineHeight:1.6,marginBottom:12}}>{open.summary.leadSentence}</div>
              )}
              <ImportReceiptExtras importId={open.id} undone={!!open.reversedAt} style={{marginBottom:10}}/>
              <div style={{fontSize:11.5,color:T.ink3}}>Recorded {open.committedAt?displayOrgDate(open.committedAt):""}. Stored at the moment it committed, this screen never recomputes it.</div>
              {/* FIX-52: every receipt that undoes as a whole offers Undo for its
                  window, whether or not it reconciles. */}
              <div style={{marginTop:14,borderTop:"1px solid "+T.bg3,paddingTop:12}}>
                {/* IMPORT-8: just undone here, Undo stays on screen: who stayed, and Remove them too */}
                {open.justUndone
                  ? <ImportUndo importId={open.id} />
                  : open.reversedAt
                  ? <div data-testid="import-receipt-undone" style={{fontSize:12.5,color:open.undoneSentence?T.ink:T.ink3,fontWeight:open.undoneSentence?700:400}}>{open.undoneSentence||`Undone ${displayOrgDate(open.reversedAt)}.`}{open.undoWindow?` Undo was open for ${open.undoWindow} from the import.`:""}</div>
                  : open.canUndo
                    ? <>
                        <ImportUndo importId={open.id} onUndone={r=>{ setOpen(o=>o?{...o,reversedAt:new Date().toISOString(),canUndo:false,undoneSentence:(r&&r.sentence)||null,justUndone:!!(r&&r.stayedCount)}:o); apiFetch("/imports").then(r=>setRows(Array.isArray(r.imports)?r.imports:[])).catch(()=>{}); }}/>
                        {open.undoUntil&&<div data-testid="import-receipt-undo-until" style={{fontSize:11.5,color:T.ink3,marginTop:6}}>{open.undoSentence||`Undo available until ${displayOrgDateShort(open.undoUntil, orgTodayCivil())}.`}</div>}
                      </>
                    : open.undoUntil
                      // POLISH-13 item 5: past its window the receipt says so, instead of no word at all
                      ? <div data-testid="import-receipt-undo-closed" style={{fontSize:12.5,color:T.ink3}}>{open.undoSentence||`Undo window closed ${displayOrgDateShort(open.undoUntil, orgTodayCivil())}.`}</div>
                      : null}
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
