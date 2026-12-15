import { useState, useEffect } from "react";
import { API } from "../../api";
import { downloadFile } from "../../lib/downloadFile";   // HOUSE-2: it always says what happened
import { T, SectionLabel } from "../shared";

// TRUST-2 — appears only when /legal/dpa says the agreement is published.
export function DpaDownload(){
  const [pub,setPub]=useState(false);
  useEffect(()=>{ fetch(`${API}/legal/dpa`).then(r=>r.json()).then(d=>setPub(!!d.published)).catch(()=>{}); },[]);
  if(!pub)return null;
  const get=()=>downloadFile("/legal/dpa.pdf","steward-data-processing-agreement.pdf");
  return <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"}}>
    <SectionLabel>Data processing agreement</SectionLabel>
    <div style={{fontSize:13,color:T.ink3,marginBottom:10}}>The terms under which Steward processes your organization's data, and the list of subprocessors.</div>
    <button onClick={get} style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:8,padding:"8px 14px",fontSize:13,fontWeight:700,color:T.ink,cursor:"pointer"}}>Download the DPA</button>
  </div>;
}
