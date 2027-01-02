import { useState, useEffect } from "react";
import { apiFetch } from "../../api";
import { downloadFile } from "../../lib/downloadFile";   // HOUSE-2: it always says what happened
import IssuedReceipts from "./IssuedReceipts";   // TRUTH-3: every issued receipt
import { errorMessage } from "../../lib/domainError";
import { T, SectionLabel } from "../shared";
import { MailTypeSwitches } from "../MailTypes";
import { isPlaceholderEin, PLACEHOLDER_EIN_WARNING } from "../../../../shared/placeholderCopy.js";
import { receiptFieldsMissing, receiptsStepSentence, unsavedLegalFields } from "../../../../shared/receiptsReady.js";   // MONEY-3 item 4: the one rule
import { receiptBadge } from "../../lib/receiptBadge";
import { useMailTypes } from "../../lib/mailTypes";
import YearEndStatements from "./YearEndStatements";   // YEAREND-1
import SignatureField from "../letters/SignatureField";   // LETTERS-1: the receipt signer's signature on letters

export function fmtDollars(n){
  return "$"+Math.round(n||0).toLocaleString();
}

// Tax Receipting settings — its own module-scope component (like
// GivingPagesManager above) rather than inlined in Settings' body, since
// it carries meaningfully more state (legal fields form + enable gate +
// preview + a separate year-end dry-run/generate flow) than the simple
// list-of-items pattern Custom Fields/Impact Metrics use. See CLAUDE.md
// "Tax receipting" — US-only v1, cash gifts only, receipts auto-send for
// online gifts once enabled, offline gifts are one click from DonorProfile.
export function TaxReceiptsManager({orgId,isAdmin,isReadOnly,focus=null}){
  const [form,setForm]=useState({legalName:"",ein:"",receiptAddress:"",receiptSignatureName:"",receiptSignatureTitle:"",receiptCustomMessage:"",receiptsEnabled:false});
  const [loaded,setLoaded]=useState(false);
  const [onFile,setOnFile]=useState(null);   // YEAREND-2: what is saved, beside what is typed. Statements print what is saved.
  const { page: mailPage, types: mailTypes } = useMailTypes();   // POLISH-5: the badge reads the switches
  const [saving,setSaving]=useState(false);
  const [saveErr,setSaveErr]=useState("");
  const [saveMsg,setSaveMsg]=useState("");
  const [previewLoading,setPreviewLoading]=useState(false);

  // YEAREND-1: the year-end statements (YearEndStatements.jsx) ask again when a field is saved, and send her to the box that is empty.
  const [savedN,setSavedN]=useState(0);
  const [paperNotes,setPaperNotes]=useState([]);   // FIX-312: what they typed that a receipt can't print
  const goTo=key=>{ const el=document.getElementById(`receipt-${key}`); if(el){ el.scrollIntoView({block:"center",behavior:"smooth"}); if(el.focus) el.focus({preventScroll:true}); } };

  useEffect(()=>{
    apiFetch("/org").then(o=>{
      setPaperNotes(o.paperNotes||[]);
      setOnFile({legalName:o.legal_name,ein:o.ein,receiptAddress:o.receipt_address,messageLeft:o.receipt_message_left});
      setForm({
        legalName:o.legal_name||"", ein:o.ein||"", receiptAddress:o.receipt_address||"",
        receiptSignatureName:o.receipt_signature_name||"", receiptSignatureTitle:o.receipt_signature_title||"",
        receiptCustomMessage:o.receipt_custom_message||"", receiptsEnabled:!!o.receipts_enabled,
      });
      setLoaded(true);
    }).catch(()=>setLoaded(true));
  },[]);

  // Home's card and any link to one box land on it (?section=receipts#ein); "year-end" is the statements themselves.
  useEffect(()=>{ if(loaded&&focus) setTimeout(()=>goTo(focus),60); },[loaded,focus]);

  const receiptsMissing=receiptFieldsMissing(form);   // MONEY-3 item 4: the same rule the server and Home's checklist read
  const canEnable=receiptsMissing.length===0;

  async function save(overrideEnabled){
    setSaving(true); setSaveErr(""); setSaveMsg("");
    const nextEnabled=overrideEnabled!==undefined?overrideEnabled:form.receiptsEnabled;
    try{
      const updated=await apiFetch(`/orgs/${orgId}`,{method:"PATCH",body:JSON.stringify({
        legalName:form.legalName, ein:form.ein, receiptAddress:form.receiptAddress,
        receiptSignatureName:form.receiptSignatureName, receiptSignatureTitle:form.receiptSignatureTitle,
        receiptCustomMessage:form.receiptCustomMessage, receiptsEnabled:nextEnabled,
      })});
      setForm({
        legalName:updated.legal_name||"", ein:updated.ein||"", receiptAddress:updated.receipt_address||"",
        receiptSignatureName:updated.receipt_signature_name||"", receiptSignatureTitle:updated.receipt_signature_title||"",
        receiptCustomMessage:updated.receipt_custom_message||"", receiptsEnabled:!!updated.receipts_enabled,
      });
      setPaperNotes(updated.paperNotes||[]);
      setOnFile({legalName:updated.legal_name,ein:updated.ein,receiptAddress:updated.receipt_address,messageLeft:updated.receipt_message_left});
      setSaveMsg("Saved."); setSavedN(n=>n+1);
      setTimeout(()=>setSaveMsg(""),3000);
    }catch(e){ setSaveErr(errorMessage(e, "Failed to save.")); }
    setSaving(false);
  }

  async function downloadPreview(){
    setPreviewLoading(true);
    await downloadFile("/receipts/preview","the sample receipt",{open:true});
    setPreviewLoading(false);
  }

  const inp={width:"100%",boxSizing:"border-box",border:"1px solid "+T.bg3,borderRadius:10,padding:"9px 12px",fontSize:13,color:T.ink,background:T.bg,outline:"none",marginBottom:12,fontFamily:"inherit"};
  const lbl={fontSize:11,fontWeight:700,color:T.ink3,marginBottom:4};

  // POLISH-5: the badge says what is sent, read from the two switches below it.
  const badge=receiptBadge(form.receiptsEnabled, mailPage?mailTypes:null, !!(mailPage&&mailPage.mailOn));
  if(!loaded) return <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px",fontSize:13,color:T.ink3}}>Loading…</div>;

  return(
    <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px",display:"flex",flexDirection:"column",gap:24}}>
      <div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:6}}>
          <SectionLabel>Tax Receipts</SectionLabel>
          <span data-testid="tax-receipts-badge" style={{fontSize:10,fontWeight:700,padding:"3px 9px",borderRadius:99,background:badge.on?T.wash:T.bg2,color:badge.on?T.greenText:T.ink3,border:"1px solid "+(badge.on?T.greenLine:T.bg3)}}>
            {badge.words}
          </span>
        </div>
        <div style={{fontSize:13,color:T.ink3,marginBottom:16,lineHeight:1.6}}>
          US donors need a written acknowledgment for any single gift of $250+ to claim the deduction (IRC §170(f)(8)). Fill in your organization's legal details below, then online gifts get an automatic, branded receipt, offline gifts are one click from a donor's Gifts &amp; Pledges tab.
        </div>
        <div style={{marginTop:-8,marginBottom:14}}><MailTypeSwitches keys={["gift_receipt","year_end"]} from="tax_receipts"/></div>

        <div style={lbl}>Legal name</div>
        <input id="receipt-legalName" value={form.legalName} onChange={e=>setForm(f=>({...f,legalName:e.target.value}))} placeholder="e.g. CREO Arts, Inc." style={inp} disabled={!isAdmin||isReadOnly}/>

        <div style={lbl}>EIN</div>
        <input id="receipt-ein" value={form.ein} onChange={e=>setForm(f=>({...f,ein:e.target.value}))} placeholder="XX-XXXXXXX" style={inp} disabled={!isAdmin||isReadOnly}/>
        {isPlaceholderEin(form.ein)&&<div data-testid="ein-placeholder-warning" style={{fontSize:12.5,color:T.ink,background:T.bg,borderLeft:"3px solid " + T.gold,padding:"6px 10px",margin:"-4px 0 10px",lineHeight:1.5}}>{PLACEHOLDER_EIN_WARNING}</div>}

        <div style={lbl}>Receipt address</div>
        <textarea id="receipt-receiptAddress" value={form.receiptAddress} onChange={e=>setForm(f=>({...f,receiptAddress:e.target.value}))} placeholder={"123 Main St\nAnytown, ST 00000"} rows={2} style={{...inp,resize:"vertical"}} disabled={!isAdmin||isReadOnly}/>

        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
          <div>
            <div style={lbl}>Signature name (optional)</div>
            <input id="receipt-signatureName" value={form.receiptSignatureName} onChange={e=>setForm(f=>({...f,receiptSignatureName:e.target.value}))} placeholder="e.g. Jordan Lee" style={inp} disabled={!isAdmin||isReadOnly}/>
          </div>
          <div>
            <div style={lbl}>Signature title (optional)</div>
            <input value={form.receiptSignatureTitle} onChange={e=>setForm(f=>({...f,receiptSignatureTitle:e.target.value}))} placeholder="e.g. Executive Director" style={inp} disabled={!isAdmin||isReadOnly}/>
          </div>
        </div>
        <div style={{margin:"12px 0 16px"}}>
          <div style={lbl}>Signature picture (optional)</div>
          <SignatureField scope="org" signerName={form.receiptSignatureName} isReadOnly={!isAdmin||isReadOnly}/>
        </div>

        <div style={lbl}>Custom message (optional)</div>
        <textarea value={form.receiptCustomMessage} onChange={e=>setForm(f=>({...f,receiptCustomMessage:e.target.value}))} placeholder="A warm line or two for {{donor_name}}, added to every receipt." rows={3} style={{...inp,resize:"vertical",marginBottom:6}} disabled={!isAdmin||isReadOnly}/>

        {/* FIX-277: a message saved with a field a receipt can't fill. The receipt goes without it. */}
        {onFile&&(onFile.messageLeft||[]).length>0&&<div data-testid="receipt-message-left" style={{fontSize:12,color:T.brassText,background:T.gold100,borderRadius:8,padding:"8px 12px",marginBottom:12}}>{`This message is left off your receipts until you fix ${onFile.messageLeft.join(", ").replace(/, ([^,]*)$/," and $1")}.`}</div>}
        {paperNotes.length>0&&<div role="status" style={{fontSize:12,color:T.brassText,background:T.gold100,borderRadius:8,padding:"8px 12px",marginBottom:12,lineHeight:1.5}} data-testid="receipts-unprinted">{paperNotes.join(" ")}</div>}

        {!canEnable&&<div style={{fontSize:12,color:T.brassText,background:T.gold100,borderRadius:8,padding:"8px 12px",marginBottom:12}} data-testid="receipts-missing">{`Legal name, EIN, and receipt address are all required before receipts can be enabled. ${receiptsStepSentence({ missing: receiptsMissing })}`}</div>}

        {saveErr&&<div style={{fontSize:12,color:T.terraText,background:T.terra100,borderRadius:8,padding:"8px 12px",marginBottom:12}}>{saveErr}</div>}

        {isAdmin&&(
          <div style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap"}}>
            <button onClick={()=>save()} disabled={saving||isReadOnly} title={isReadOnly?"Reactivate your subscription to make changes.":undefined}
              style={{background:T.white,border:"1.5px solid "+T.ink,borderRadius:8,padding:"8px 15px",color:T.ink,fontSize:12,fontWeight:700,cursor:(saving||isReadOnly)?"not-allowed":"pointer",opacity:(saving||isReadOnly)?0.6:1}}>
              {saving?"Saving…":"Save settings"}
            </button>
            <button onClick={()=>save(!form.receiptsEnabled)} disabled={saving||isReadOnly||(!form.receiptsEnabled&&!canEnable)}
              title={isReadOnly?"Reactivate your subscription to make changes.":(!form.receiptsEnabled&&!canEnable)?"Fill in legal name, EIN, and receipt address first.":undefined}
              style={{background:form.receiptsEnabled?T.terra100:T.green,border:"1px solid "+(form.receiptsEnabled?T.terra200:T.greenLine),borderRadius:8,padding:"9px 16px",color:form.receiptsEnabled?T.terraText:T.onFill,fontSize:12,fontWeight:700,cursor:(saving||isReadOnly||(!form.receiptsEnabled&&!canEnable))?"not-allowed":"pointer",opacity:(saving||isReadOnly||(!form.receiptsEnabled&&!canEnable))?0.6:1}}>
              {form.receiptsEnabled?"Disable receipts":"Enable receipts"}
            </button>
            <button onClick={downloadPreview} disabled={previewLoading} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"9px 16px",color:T.ink2,fontSize:12,fontWeight:600,cursor:previewLoading?"not-allowed":"pointer"}}>
              {previewLoading?"Generating…":"Preview receipt"}
            </button>
            <span data-testid="receipt-preview-note" style={{fontSize:12,color:T.ink3}}>Preview, addressed to a sample donor.</span>
            {saveMsg&&<span style={{fontSize:12,color:T.greenText,fontWeight:600}}>✓ {saveMsg}</span>}
          </div>
        )}
      </div>

      {isAdmin&&<YearEndStatements isReadOnly={isReadOnly} onFill={goTo} stamp={savedN} unsaved={unsavedLegalFields(form,onFile)}/>}
      <IssuedReceipts isAdmin={isAdmin} isReadOnly={isReadOnly} find={/^issued-/.test(focus||"")?focus.slice(7):""}/>
    </div>
  );
}
