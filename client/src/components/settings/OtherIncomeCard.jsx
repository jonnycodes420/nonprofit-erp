// settings/OtherIncomeCard.jsx · SETTINGS-1 moved it out of Settings.jsx, and it hears an org change now. Other income this year
// (BUILD-88a A.6), on Settings, Organization. Admins only; the server refuses anybody else.
import { useState, useEffect, useRef } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { useChanged } from "../../lib/changes";
import AmountInput from "../inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../../lib/amountInput";

export function OtherIncomeCard({orgId}){
  // BUILD-88a A.6 — "Other income this year": one figure the org keeps
  // elsewhere, off by default, shown under giving on the board and never added
  // to it.
  const [otherIncomeOn,setOtherIncomeOn]=useState(null);
  const [otherIncome,setOtherIncome]=useState("");
  const [otherIncomeSaved,setOtherIncomeSaved]=useState("");
  const typing=useRef(false);   // a figure being typed is never read over
  const read=()=>apiFetch("/org").then(o=>{
    setOtherIncomeOn(!!(o?.otherIncomeEnabled??o?.other_income_enabled));
    const v=o?.otherIncomeThisYear??o?.other_income_this_year;
    if(!typing.current)setOtherIncome(v==null?"":String(v));
  }).catch(()=>{});
  useEffect(()=>{read();},[]);   // eslint-disable-line react-hooks/exhaustive-deps
  useChanged(["org"],read);
  async function toggleOtherIncome(){
    const next=!otherIncomeOn; setOtherIncomeOn(next);
    try{ await apiFetch(`/orgs/${orgId}`,{method:"PATCH",body:JSON.stringify({otherIncomeEnabled:next})}); }
    catch{ setOtherIncomeOn(!next); }
  }
  async function saveOtherIncome(){
    if (!amountsOk(otherIncome)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setOtherIncomeSaved("");
    try{ await apiFetch(`/orgs/${orgId}`,{method:"PATCH",body:JSON.stringify({otherIncomeThisYear:otherIncome})});
         typing.current=false; setOtherIncomeSaved("Saved"); }
    catch(e){ setOtherIncomeSaved(errorMessage(e,"That figure could not be saved.")); }
  }
  if(otherIncomeOn===null)return null;
  return(
      <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"}}>
        {/* BUILD-88a A.6 — Steward counts GIVING. An organisation with earned
            income keeps that figure somewhere else; this is where it says so,
            on its own line under giving on the board, never added to it. */}
        {otherIncomeOn!==null&&(
          <div >
            <label style={{display:"flex",alignItems:"flex-start",gap:12,cursor:"pointer"}}>
              <input type="checkbox" checked={otherIncomeOn} onChange={toggleOtherIncome} data-testid="other-income-toggle"
                style={{width:16,height:16,marginTop:2,cursor:"pointer",accentColor:T.greenLine}}/>
              <div>
                <div style={{fontSize:14,fontWeight:600,color:T.ink}}>Show other income on the board dashboard</div>
                <div style={{fontSize:12,color:T.ink3,marginTop:1}}>Steward counts gifts. Earned income, a store, tickets, program fees, is not tracked here, so this is one figure you type. It appears on its own line under giving and is never added to it.</div>
              </div>
            </label>
            {otherIncomeOn&&(
              <div style={{display:"flex",gap:8,alignItems:"center",marginTop:10,marginLeft:28,flexWrap:"wrap"}}>
                <AmountInput value={otherIncome} onChange={e=>{ typing.current=true; setOtherIncome(e.target.value); }}
                  aria-label="Other income this year" data-testid="other-income-amount" placeholder="e.g. 41,250"
                  style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"8px 10px",color:T.ink,fontSize:13,outline:"none",width:160}}/>
                <button onClick={saveOtherIncome}
                  style={{background:T.greenDk,border:"none",borderRadius:8,padding:"8px 14px",color:T.onFill,fontSize:12.5,fontWeight:700,cursor:"pointer"}}>Save</button>
                {otherIncomeSaved&&<span style={{fontSize:12,color:T.ink3}}>{otherIncomeSaved}</span>}
              </div>
            )}
          </div>
        )}
      </div>
  );
}
