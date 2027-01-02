import { useState, useEffect, lazy, Suspense } from "react";
import { AtlasSettings } from "./AtlasSettings";   // AGENT-5
import { BrandKitManager } from "./BrandKit";
import { RecordLink, useUrlWriter } from "./RecordLink";
import { T, alpha, activeMark, Pill, SectionLabel, fmt, quietPhrase, Modal } from "./shared";
import { MoveCard } from "./MoveIn";
import { YourWords } from "./YourWords";
import { apiFetch, billingErrorMessage } from "../api";
import { downloadFile, saveFile } from "../lib/downloadFile";   // HOUSE-2: it always says what happened
import UpgradeModal from "./UpgradeModal";
import { BillingInvoices, PlanTalkLink } from "./settings/BillingMore";   // HONEST-2 item 3
import { FlowWord } from "./connections/flowParts";   // HONEST-2 item 1
import { leaveIfClean } from "../lib/dirtyGuard";
import { errorMessage } from "../lib/domainError";
import { ApiKeysPanel } from "./ApiKeysPanel";
import { ConnectionsPage } from "./Connections";
import { SecurityPanel } from "./SecurityPanel";
import SupportAccessCard from "./SupportAccessCard";   // FIX-57
import { PrivacyPanel } from "./PrivacyPanel";
import { MenuSection } from "./settings/OrgMenuEditor";   // NAV-1 (menu)
import { MyEmailPanel, useMorningEmailValue } from "./MyEmail";   // STAFF-MAIL-1
import { BellNotices } from "./settings/BellNotices";   // FIX-77 item 4
import { PhoneAlerts } from "./settings/PhoneAlerts";   // FIX-119
import { MailTypesSettings, GoingOut } from "./MailTypes";   // SEND-GATE-2
import JourneyBuilder from "./JourneyBuilder";
import { displayDate } from "../../../shared/displayDate";
import { askConfirm } from "./ConfirmDialog"; import { ADD_DATE, backFromAddDate } from "../lib/addADate";   // FIX-116
import { offerUndo } from "./EditHistory";
import { planDisplayName, planDisplayBand } from "../lib/planNames";
import { BillingBand } from "./BillingBand";
import MyProfile from "./MyProfile";
import AppearancePage from "./settings/AppearancePage";   // APPEAR-1
import { countLabel, plural } from "../../../shared/countWords.js";
import { GivingPagesManager } from "./settings/GivingPagesManager";
import { BrandingManager } from "./settings/BrandingManager";
import { QuestionsEmail } from "./settings/QuestionsEmail";   // FIX-88
import { TimezoneCard } from "./settings/TimezoneCard";
import { CfTypeHelp } from "./settings/CfTypeHelp";   // LIST-4
import { MajorGiftsCheckbox } from "./settings/MajorGiftsCheckbox";   // PROSPECT-1, moved by WEALTH-1
import { SeesSelect, InviteSees } from "./settings/TeamAccess";   // ACCESS-2: who a member sees
import { WealthScoresTeamSetting } from "./settings/WealthScoresTeamCard";   // WEALTH-1
import { BoardPackRecipientsCard } from "./settings/BoardPackRecipientsCard";
import { ProcessingRatesCard } from "./settings/ProcessingRatesCard";
import { MatchingEmployersCard } from "./settings/MatchingEmployersCard";
import { CoverFeesCard } from "./settings/CoverFeesCard";
import { GivingLevelsCard } from "./settings/GivingLevelsCard";
import { GiftCheckCard } from "./settings/GiftCheckCard";
import { TaxReceiptsManager } from "./settings/TaxReceiptsManager";
import { OrgNameCard } from "./settings/OrgNameCard";   // FLOWS-2
import { useAuth } from "../main";   // FLOWS-2: refreshOrg, as Communications reads it
import { AddPhotos } from "./settings/AddPhotos";
import { DpaDownload } from "./settings/DpaDownload";
import { BringInAFile } from "./settings/BringInAFile";
import { ImportsDrop } from "./settings/ImportsDrop";
import { InvitedList } from "./settings/InvitedList";   // WALKB-2: pending invites under Team
import { EmptyTrash } from "./settings/EmptyTrash";
import { TrashLink, useTrashCount, trashLabel } from "./settings/TrashLink";   // FLOWS-4
import { DataSectionTop } from "./settings/DataSectionTop";   // FLOWS-4
import { SavedMappings } from "./settings/SavedMappings";
import { ImportsHistory, VerificationSheets } from "./settings/ImportsHistory";   // MIGRATE-1: the sheets
import { InboundEmailCard } from "./settings/InboundEmailCard";
import { GivingSourcesManager } from "./settings/GivingSourcesManager";
import { BccAddressCard } from "./settings/BccAddressCard";
import { AuditLog } from "./settings/AuditLog";
import { StaffBoardList } from "./settings/StaffBoardList"; import { TouchTypesCard } from "./settings/TouchTypesCard";   // TOUCH-1
import { SETTINGS_TABS, DEFAULT_SECTION, BILLING_STATUS_META, landing, groupsFor, canOpen, heldBack } from "./settings/settingsTabs";
import { SettingsShell } from "./settings/SettingsShell";   // SETTINGS-1: the second rail, the search, the phone's list
import { SendingDomainCard } from "./settings/SendingDomainCard";
import { YourVoiceCard } from "./settings/YourVoiceCard";
import { OtherIncomeCard } from "./settings/OtherIncomeCard";
import { CustomizeNavBody } from "./CustomizeNav";
import { useSigner, waitingWords } from "../lib/signer";
import { useIsPhone } from "../lib/stickyRail";
import { useLook } from "../theme/theme";
import { retryImport } from "../lib/lazyRetry";
import { displayOrgDate } from "../lib/orgDay";
import { impactExample } from "../lib/impactExample";
import SettingsSetup from "./onboarding/SettingsSetup";   // ONBOARD-2
import { VIEWER, ROLES, ROLE_LABEL, roleWord } from "../../../shared/viewOnly.js"; import { ViewerExports } from "./settings/ViewerExports";   // ACCESS-1
import { RoleTable } from "./settings/RoleTable";   // POLISH-14 item 5
import { ExportManifest, readManifest } from "./settings/ExportManifest";   // HONEST-13 item 5
import AmountInput from "./inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../lib/amountInput";
export { PortalWebsiteSnippet, PortalWebsiteSnippetCard } from "./settings/PortalWebsiteSnippet";
export { ImpactUpdatesManager } from "./settings/ImpactUpdatesManager";
export { GivingSourcesManager } from "./settings/GivingSourcesManager";

const MediaLibrary=lazy(()=>retryImport(()=>import("./MediaLibrary")));   // Brand kit, Photos: the same library Communications opens

export function Settings({auth,logout,initialSection,initialTab,initialFocus,onNavigate,menu,useMailSentence}) {
  const { refreshOrg } = useAuth() || {};   // FLOWS-2: a saved org name is read back into the app
  // THE TDZ RULE. Every const the tab filter reads is declared above it: the
  // Audit log tab is admin-only, so the list she has reads `isAdmin`, which
  // used to be declared six lines further down. A component-scope const read
  // above its declaration is a blank screen, and this is the fifth time that
  // class has cost a build (see CLAUDE.md and scripts/ci/tdz-scan.js).
  const userName=auth?.user?.name||"User";
  const userEmail=auth?.user?.email||"";
  const userRole=auth?.user?.role||"staff";
  const isAdmin=userRole==="admin";
  const isPortalTier=auth?.org?.plan==="portal";
  const trashN=useTrashCount(!!isAdmin);   // FLOWS-4: Settings → Trash carries its count
  const viewer=userRole===VIEWER;   // ACCESS-1: a viewer has no Team or Connections
  const who={isAdmin,viewer,portalTier:isPortalTier};
  const groups=groupsFor(who);
  const phone=useIsPhone();
  // SETTINGS-1: where she is, { section, tab, focus }. With no section named, a desk opens Your preferences
  // and a phone opens the list. A setting she can't open says so on its own page (TRUST-3), never another page.
  const [at,setAt]=useState(()=>landing(initialSection,initialTab,initialFocus));
  const here=at||(phone?null:landing(DEFAULT_SECTION));
  const item=here?SETTINGS_TABS.find(t=>t.id===here.section):null;
  const [heading,setHeading]=useState(null);   // FIX-111: a page inside Connections says its own name
  const tab=here?here.tab:null, wantFocus=here?here.focus:null;
  const refused=!!item&&!canOpen(item,who);
  // Billing and the Audit log have sentences of their own below; the rest share one.
  const section=!item||(refused&&item.id!=="billing"&&item.id!=="audit")?null:item.id;
  // The address: a click is a step Back undoes (FIX-74); the one the page opened on is replaced when it was an
  // old id, keeping what else it carried (?daily=1 from the weekly email, ?import= from a receipt).
  const goUrl=useUrlWriter();
  const hrefOf=(id,t)=>"/app/settings?section="+encodeURIComponent(id)+(t?"&subtab="+encodeURIComponent(t):"");
  useEffect(()=>{
    if(!at||!/^\/app\/settings\/?$/.test(window.location.pathname))return;
    const q=new URLSearchParams(window.location.search);
    if(q.get("section")===at.section&&(!at.tab||!q.get("subtab")||q.get("subtab")===at.tab))return;
    q.set("section",at.section); if(at.tab)q.set("subtab",at.tab); else q.delete("subtab");
    goUrl("/app/settings?"+q.toString(),true);
  },[]);  // eslint-disable-line react-hooks/exhaustive-deps
  const setSection=(id,t)=>leaveIfClean(()=>{
    const to=landing(id,t); if(!to)return;
    setAt(to); goUrl(hrefOf(to.section,to.tab)); window.scrollTo(0,0);
  });
  const toList=()=>leaveIfClean(()=>{ setAt(null); goUrl("/app/settings"); window.scrollTo(0,0); });
  const signer=useSigner();
  const mail=useMorningEmailValue(), look=useLook();

  const [team,setTeam]=useState([]);
  const [showInvite,setShowInvite]=useState(false);
  const [invEmail,setInvEmail]=useState("");
  const [invRole,setInvRole]=useState("staff");
  const [invAccess,setInvAccess]=useState({});   // ACCESS-2
  const [inviting,setInviting]=useState(false);
  const [inviteResult,setInviteResult]=useState(null);
  const [invVer,setInvVer]=useState(0);   // WALKB-2: the Invited list reloads after an invite
  const [invErr,setInvErr]=useState("");
  const [copied,setCopied]=useState(false);

  const [stripe,setStripe]=useState(null);
  const [stripeLoading,setStripeLoading]=useState(false),[stripeSaid,setStripeSaid]=useState("");

  const [orgSlug,setOrgSlug]=useState(auth?.org?.org_slug||"");

  // BUILD-78 — one list per entity; archive/restore, never delete; type
  // immutable after creation (the modal says so instead of hiding it).
  const [customFields,setCustomFields]=useState({donor:[],gift:[]});
  const [cfEntity,setCfEntity]=useState("donor");
  // BUILD-80 Part 10 — the kept-raw surface: stored custom values that do
  // not coerce under their field's current type, with a fix-in-place.
  const [keptRaw,setKeptRaw]=useState(null);
  const [keptRawEdits,setKeptRawEdits]=useState({});
  const loadKeptRaw=()=>apiFetch("/custom-fields/kept-raw").then(r=>setKeptRaw(r.keptRaw||[])).catch(()=>setKeptRaw([]));
  useEffect(()=>{ if(isAdmin) loadKeptRaw(); },[]); // eslint-disable-line
  const fixKeptRaw=async(row)=>{
    const val=keptRawEdits[`${row.donorId}|${row.key}`];
    if(val===undefined)return;
    try{
      await apiFetch(`/custom-fields/kept-raw/${row.donorId}`,{method:"PUT",body:JSON.stringify({key:row.key,value:val})});
      loadKeptRaw();
    }catch(e){alert(e.details?.[0]?.error||errorMessage(e, "That value still doesn't match the field's type."));}
  };
  const [cfShowArchived,setCfShowArchived]=useState(false);
  const [showAddField,setShowAddField]=useState(false);
  const [editingField,setEditingField]=useState(null);
  const [cfForm,setCfForm]=useState({label:"",type:"text",options:[]});
  const [cfOptInput,setCfOptInput]=useState("");
  const [cfSaving,setCfSaving]=useState(false);
  async function reloadCf(entity){
    try{
      const rows=await apiFetch(`/custom-fields?entity=${entity}&includeArchived=1`);
      setCustomFields(prev=>({...prev,[entity]:Array.isArray(rows)?rows:[]}));
    }catch{/* section renders empty */}
  }

  const [impactMetrics,setImpactMetrics]=useState([]);
  const [showAddMetric,setShowAddMetric]=useState(false);
  const [editingMetric,setEditingMetric]=useState(null);
  const [imForm,setImForm]=useState({name:"",dollarThreshold:"",outcomeTemplate:""});
  const [imSaving,setImSaving]=useState(false);

  const [billing,setBilling]=useState(null);
  const [impact,setImpact]=useState(null);
  const [impactOpen,setImpactOpen]=useState(false);
  const [portalLoading,setPortalLoading]=useState(false);

  const [portalError,setPortalError]=useState("");
  const [portalUrl,setPortalUrl]=useState("");   // fallback link when the pop-up is blocked
  const [upgradeModal,setUpgradeModal]=useState(null);
  const isReadOnly=billing?.accessState==="read_only";


  const [sampleStatus,setSampleStatus]=useState(null);
  // BUILD-96 Part 3 — the Anthropic disclosure and its per-org switch.
  const [aiStatus,setAiStatus]=useState(null);
  const [aiSaving,setAiSaving]=useState(false);
  async function toggleAi(next){
    if(aiSaving)return;
    setAiSaving(true);
    try{
      const r=await apiFetch("/org/ai-settings",{method:"PATCH",body:JSON.stringify({enabled:next})});
      setAiStatus(a=>({...(a||{}),enabled:r.enabled,chequeReading:r.configured&&r.enabled,agentDrafting:r.configured&&r.enabled}));
    }catch(e){ /* the switch stays where it was; the server is the gate */ }
    setAiSaving(false);
  }
  const [sampleLoading,setSampleLoading]=useState(false);
  const [sampleClearing,setSampleClearing]=useState(false);
  const [exporting,setExporting]=useState(false);
  const [exportingCsv,setExportingCsv]=useState(false);
  // FIX-6 item 4 — the done state: what was built, and a link that still works.
  const [csvExport,setCsvExport]=useState(null);
  const [csvErr,setCsvErr]=useState("");

  useEffect(()=>{
    apiFetch("/org/team").then(setTeam).catch(()=>{});
    apiFetch("/stripe/status").then(setStripe).catch(()=>{});
    apiFetch("/billing/status").then(setBilling).catch(()=>setBilling(false));   // TRUST-3 item 1: a failed read says so
    apiFetch("/impact").then(setImpact).catch(()=>{});
    if(!auth?.org?.org_slug){
      apiFetch("/org").then(r=>{ if(r.org_slug) setOrgSlug(r.org_slug); }).catch(()=>{});
    }
    reloadCf("donor");reloadCf("gift");
    apiFetch("/impact-metrics").then(setImpactMetrics).catch(()=>{});
    apiFetch("/org/sample-data-status").then(setSampleStatus).catch(()=>{});
    apiFetch("/org/ai-status").then(setAiStatus).catch(()=>{});
  },[]);


  // BUILD-90 90b — the cancel button's two outcomes, said plainly: before the
  // first charge nothing was ever billed; after one, access runs out with the
  // month already paid for. Asks once, because it ends a paid relationship.
  const [cancelBusy,setCancelBusy]=useState(false);
  const [cancelNote,setCancelNote]=useState("");
  const [confirmCancel,setConfirmCancel]=useState(false);
  async function cancelSubscription(){
    if(!confirmCancel){ setConfirmCancel(true); setCancelNote(billing?.cancelIsFree
      ? "Press again to cancel. You have not been charged and you will not be."
      : "Press again to cancel. You keep access until the end of the month you have paid for."); return; }
    setCancelBusy(true); setConfirmCancel(false);
    try{
      const r=await apiFetch("/billing/cancel",{method:"POST"});
      setCancelNote(r?.when==="now"
        ? (r.neverCharged ? "Cancelled. You were never charged." : "Cancelled. You will not be charged again.")
        : r?.message||"Cancelled. You will not be charged again and you keep access until the end of this billing period.");
      apiFetch("/billing/status").then(setBilling).catch(()=>{});
    }catch(e){ setCancelNote(billingErrorMessage(e,"Couldn't cancel. Please try again, or reply to your Steward email and we'll do it for you.")); }
    finally{ setCancelBusy(false); }
  }

  // FIX-32: "Keep Steward" after a cancel inside the trial: a new Checkout
  // on the plan already chosen, ending its free period on the same date.
  const [keepBusy,setKeepBusy]=useState(false);
  const [keepNote,setKeepNote]=useState("");   // FIX-214: said beside the button
  async function keepSteward(){
    setKeepBusy(true); setKeepNote("");
    try{
      const r=await apiFetch("/billing/create-checkout",{method:"POST",body:JSON.stringify({keep:true,plan:billing?.plan})});
      window.location.href=r.url;
    }catch(e){ setKeepBusy(false); setKeepNote(billingErrorMessage(e,"Checkout could not be opened. Please try again."));
      if(e?.reopened) apiFetch("/billing/status").then(setBilling).catch(()=>{}); }
  }

  async function openBillingPortal(){
    // Open the portal in a NEW TAB so Settings stays put, and ALWAYS reset the
    // loading state (the old same-tab redirect left the button stuck on
    // "Opening…" whenever the nav didn't happen). Pop-up-blocked and error cases
    // surface a clear message + a direct fallback link / retry (BUILD-31 Part 1).
    setPortalLoading(true); setPortalError(""); setPortalUrl("");
    try{
      const r=await apiFetch("/billing/create-portal",{method:"POST"});
      const w=window.open(r.url,"_blank","noopener,noreferrer");
      if(!w){ setPortalUrl(r.url); setPortalError("Your browser blocked the pop-up. Allow pop-ups for this site, or open the portal directly:"); }
    }catch(e){ setPortalError(billingErrorMessage(e, "Couldn't open the billing portal. Please try again.")); }
    finally{ setPortalLoading(false); }
  }


  async function loadSampleData(){
    setSampleLoading(true);
    try{
      await apiFetch("/org/load-sample-data",{method:"POST"});
      const s=await apiFetch("/org/sample-data-status");
      setSampleStatus(s);
      window.location.reload();
    }catch(e){ alert(errorMessage(e, "Failed to load sample data")); setSampleLoading(false); }
  }

  async function clearSampleData(){
    if(!(await askConfirm({title:"Remove all sample data?",body:"Every sample record goes. This cannot be undone.",yes:"Remove sample data",danger:true})))return;
    setSampleClearing(true);
    try{
      await apiFetch("/org/clear-sample-data",{method:"POST"});
      setSampleStatus({hasSampleData:false,sampleDonorCount:0});
      window.location.reload();
    }catch(e){ alert(errorMessage(e, "Failed to clear sample data")); setSampleClearing(false); }
  }

  async function exportData(){
    setExporting(true);
    await downloadFile("/org/export","steward-export.json");
    setExporting(false);
  }

  // ── FIX-6 item 4 · AN EXPORT THAT SAYS WHAT IT DID ────────────────────
  // It used to build the zip, click a hidden link, revoke the object URL and
  // put the button back. If the browser saved the file quietly, nothing on
  // screen said so; if it refused the download, nothing on screen said that
  // either, and the two were indistinguishable. Now the result is kept: the
  // filename, the row counts the server put in the zip, and a link that still
  // works, so the download can be taken again without rebuilding anything.
  // The bytes are kept while that button is on screen, so it saves them again.
  async function exportCsv(){
    setExportingCsv(true); setCsvExport(null); setCsvErr("");
    const r=await downloadFile("/org/export/csv",`steward-export-${new Date().toISOString().split("T")[0]}.zip`,{named:true,say:x=>setCsvErr(x.ok?"":x.sentence)});
    if(r.ok){
      setCsvExport({blob:r.blob,name:r.name,manifest:readManifest(r.response),bytes:r.size});
    }
    setExportingCsv(false);
  }

  async function connectStripe(){
    setStripeLoading(true);setStripeSaid("");
    try{
      const r=await apiFetch("/stripe/connect",{method:"POST"});
      window.location.href=r.url;
    }catch(e){
      setStripeSaid(errorMessage(e, "Steward couldn't open Stripe just now. Try again in a minute."));   // FIX-254: on the card, never a browser alert
      setStripeLoading(false);
    }
  }

  async function sendInvite(){
    if(!invEmail.trim()){setInvErr("Email required");return;}
    setInviting(true);setInvErr("");
    try{
      const r=await apiFetch("/auth/invite",{method:"POST",body:JSON.stringify({email:invEmail.trim(),role:invRole,...invAccess})});
      setInviteResult({link:r.inviteLink,emailSent:r.emailSent,emailMessage:r.emailMessage});setInvVer(v=>v+1);
    }catch(e){
      if(e.error==="seat_limit"){
        closeInvite();
        setUpgradeModal({reason:e.error,current:e.current,limit:e.limit,plan:e.plan});
      } else {
        setInvErr(errorMessage(e, "Failed to send invite"));
      }
    }finally{setInviting(false);}
  }

  function openAddField(){
    setEditingField(null);
    setCfForm({label:"",type:"text",options:[]});
    setCfOptInput("");
    setShowAddField(true);
  }

  function openEditField(f){
    setEditingField(f);
    setCfForm({label:f.label,type:f.type,options:Array.isArray(f.options)?f.options:[]});
    setCfOptInput("");
    setShowAddField(true);
  }

  // FIX-116: "Add a date" on a journey opens this form set to a date, and saving or closing it goes back there.
  const cfBack=section==="customization"&&wantFocus===ADD_DATE&&isAdmin&&new URLSearchParams(window.location.search).get("back")==="journeys";
  useEffect(()=>{ if(cfBack){setCfEntity("donor");openAddField();setCfForm({label:"",type:"date",options:[]});} },[]);  // eslint-disable-line react-hooks/exhaustive-deps
  function closeCfModal(){
    if(cfBack){backFromAddDate(null,()=>setShowAddField(false));return;}
    setShowAddField(false);setEditingField(null);
    setCfForm({label:"",type:"text",options:[]});
    setCfOptInput("");
  }

  function addCfOption(){
    const v=cfOptInput.trim();
    if(!v)return;
    setCfForm(f=>({...f,options:[...f.options,v]}));
    setCfOptInput("");
  }

  function removeCfOption(i){
    setCfForm(f=>({...f,options:f.options.filter((_,j)=>j!==i)}));
  }

  async function saveCfField(){
    if(!cfForm.label.trim()){return;}
    setCfSaving(true);
    try{
      if(editingField){
        await apiFetch(`/custom-fields/${editingField.id}`,{method:"PUT",body:JSON.stringify({label:cfForm.label,options:cfForm.options})});
      }else{
        const made=await apiFetch("/custom-fields",{method:"POST",body:JSON.stringify({entity:cfEntity,label:cfForm.label,type:cfForm.type,options:cfForm.options})});
        if(cfBack){backFromAddDate(made,()=>setShowAddField(false));return;}
      }
      await reloadCf(cfEntity);
      closeCfModal();
    }catch(e){alert(errorMessage(e, "Failed to save field"));}
    setCfSaving(false);
  }

  // Archive hides a field from the record, the mapper and the export, and
  // destroys nothing; restore brings every value back. There is no delete.
  async function archiveCfField(f){
    const put=confirm=>apiFetch(`/custom-fields/${f.id}/archive`,{method:"POST",...(confirm?{body:JSON.stringify({confirm:true})}:{})});
    try{
      // FIX-116: a reminder that starts from this date is named first, and turned off with it.
      const q=await put(false).then(()=>null,e=>{if(e?.error==="confirm_first")return e;throw e;});
      if(q){ if(!(await askConfirm({title:q.title,body:q.sentence,yes:q.confirm,no:q.keep})))return; await put(true); }
      await reloadCf(f.entity);
    }
    catch(e){alert(errorMessage(e, "Failed to archive field"));}
  }
  async function restoreCfField(f){
    try{await apiFetch(`/custom-fields/${f.id}/restore`,{method:"POST"});await reloadCf(f.entity);}
    catch(e){alert(errorMessage(e, "Failed to restore field"));}
  }
  async function moveCfField(f,dir){
    const live=customFields[f.entity].filter(x=>!x.archivedAt);
    const i=live.findIndex(x=>x.id===f.id);
    const j=i+dir;
    if(i<0||j<0||j>=live.length)return;
    const ids=live.map(x=>x.id);
    [ids[i],ids[j]]=[ids[j],ids[i]];
    try{await apiFetch("/custom-fields/reorder",{method:"PUT",body:JSON.stringify({entity:f.entity,ids})});await reloadCf(f.entity);}
    catch(e){alert(errorMessage(e, "Failed to reorder"));}
  }

  const CF_TYPE_LABELS={text:"Text",long_text:"Long text",number:"Number",money:"Money",date:"Date",select:"Select",multi_select:"Multi-select",checkbox:"Yes/No"};

  function openAddMetric(){
    setEditingMetric(null);
    setImForm({name:"",dollarThreshold:"",outcomeTemplate:""});
    setShowAddMetric(true);
  }

  function openEditMetric(m){
    setEditingMetric(m);
    setImForm({name:m.name,dollarThreshold:String(m.dollar_threshold),outcomeTemplate:m.outcome_template});
    setShowAddMetric(true);
  }

  function closeImModal(){
    setShowAddMetric(false);setEditingMetric(null);
    setImForm({name:"",dollarThreshold:"",outcomeTemplate:""});
  }

  async function saveImMetric(){
    if (!amountsOk(imForm.dollarThreshold)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    if(!imForm.name.trim()||!imForm.dollarThreshold||!imForm.outcomeTemplate.trim())return;
    setImSaving(true);
    try{
      if(editingMetric){
        const updated=await apiFetch(`/impact-metrics/${editingMetric.id}`,{method:"PUT",body:JSON.stringify({name:imForm.name,dollarThreshold:imForm.dollarThreshold,outcomeTemplate:imForm.outcomeTemplate,active:true})});
        setImpactMetrics(prev=>prev.map(m=>m.id===editingMetric.id?updated:m));
      }else{
        const created=await apiFetch("/impact-metrics",{method:"POST",body:JSON.stringify({name:imForm.name,dollarThreshold:imForm.dollarThreshold,outcomeTemplate:imForm.outcomeTemplate})});
        setImpactMetrics(prev=>[...prev,created]);
      }
      closeImModal();
    }catch(e){alert(errorMessage(e, "Failed to save impact metric"));}
    setImSaving(false);
  }

  async function deleteImMetric(id){
    let r;   // FIX-87 item 1: a refused delete leaves the row and says why
    try{ r=await apiFetch(`/impact-metrics/${id}`,{method:"DELETE"}); }
    catch(e){ alert(errorMessage(e,"That impact metric was not deleted.")); return; }
    setImpactMetrics(prev=>prev.filter(m=>m.id!==id));
    offerUndo(r,"impact metric",()=>apiFetch("/impact-metrics").then(rows=>Array.isArray(rows)&&setImpactMetrics(rows)).catch(()=>{}));
  }

  function closeInvite(){
    setShowInvite(false);setInvEmail("");setInvRole("staff");
    setInviting(false);setInviteResult(null);setInvErr("");setCopied(false);
  }

  function copyLink(){
    if(!inviteResult?.link)return;
    navigator.clipboard.writeText(inviteResult.link).then(()=>{setCopied(true);setTimeout(()=>setCopied(false),2000);});
  }

  const labelOf=t=>t.id==="trash"?trashLabel(trashN):t.label;   // FLOWS-4: the Trash carries its count
  // What a search can say a setting is set to: only what this page has already read.
  const cfCount=e=>customFields[e].filter(f=>!f.archivedAt).length;
  const values={
    mail,
    look:{light:"Light",dark:"Dark",match:"Match my computer"}[look.theme], text:look.textSize&&look.textSize[0].toUpperCase()+look.textSize.slice(1), motion:look.reduceMotion?"On":"Off",
    org:auth?.org?.name||"", signer:signer?(signer.missing?"Nobody yet":signer.name):"",
    team:team.length?(team.length===1?"1 person":team.length+" people"):"",
    donorFields:cfCount("donor")?countLabel(cfCount("donor"),"field"):"", giftFields:cfCount("gift")?countLabel(cfCount("gift"),"field"):"",
    ai:aiStatus&&aiStatus.configured?(aiStatus.enabled?"On":"Off"):"", plan:billing&&billing.plan?planDisplayName(billing.plan):"",
  };
  const admins=team.filter(m=>m.role==="admin").map(m=>m.name).filter(Boolean);
  const askWho=admins.length&&admins.length<3?admins.join(" or ")+" can":"An admin can";
  const held=heldBack(who)&&`${heldBack(who)} ${askWho} change them.`;
  const refusal=!item?"":item.portalTierOnly?"Donor portal isn't part of your plan.":`${item.label} is for ${item.adminOnly?"admins":"people who can make changes"}. ${askWho} help.`;
  const card={background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"};

  return(
    <SettingsShell heading={section==="connections"?heading:null} groups={groups} item={item} tab={tab} phone={phone} isAdmin={isAdmin} labelOf={labelOf} dot={!!(signer&&signer.missing)}
      values={values} hrefOf={hrefOf} onGo={setSection} onHome={()=>onNavigate&&onNavigate("dashboard")} onList={toList}
      orgName={auth?.org?.name||""} held={held} onSignOut={logout} refusal={refused&&section===null?refusal:""} viewerOk={section==="preferences"||section==="security"}>
      {/* Value-first landing (BUILD-31 Part 2.1): the first thing an org sees is
          what Steward has done for them, not a near-empty Organization card.
          Honest numbers only — forward-looking copy when there's nothing yet. */}
      {/* SETTINGS-1: on Organization only, the page it was written for. It sat over every section but Connections. */}
      {impact&&section==="org"&&(()=>{
        // BUILD-73 Part 3 — this banner leads with MONEY AT RISK, not with
        // anything Steward claims to have done. The value math describes the
        // size of the problem; it never describes Steward's results. Same
        // vocabulary as the Home hero and the landing page, on purpose.
        const atRisk=impact.atRiskAmount||0;
        const quiet=impact.quietDonorCount||0;
        const watching=impact.watchingRecurringCount||0;
        const clauses=[];
        if(atRisk>0&&quiet>0)clauses.push(<><strong style={{color:T.ink}}>{fmt(atRisk)}</strong> at risk across <strong style={{color:T.ink}}>{quiet.toLocaleString()}</strong> quiet {plural(quiet, "donor")}</>);
        let msg;
        if(clauses.length){
          msg=<>{clauses.map((c,i)=><span key={i}>{i>0?(i===clauses.length-1?" and ":", "):""}{c}</span>)}, with no gift in over {quietPhrase(impact.quietSinceDays)}. <strong style={{color:T.ink}}>No platform fee and no donor tip</strong>; gifts settle in your own Stripe.</>;
        }else if(watching>0){
          msg=<>Steward is watching <strong style={{color:T.ink}}>{watching}</strong> recurring {plural(watching, "gift")} for failed cards. <strong style={{color:T.ink}}>No platform fee, no donor tip</strong>; gifts settle in your own Stripe.</>;
        }else{
          msg=<><strong style={{color:T.ink}}>No platform fee, no donor tip.</strong> Your gifts settle in your own Stripe. Your at-risk giving appears here as donors go quiet.</>;
        }
        return (
          <div style={{background:T.white,border:"1px solid "+T.bg3,borderLeft:"3px solid "+T.gold500,borderRadius:12,padding:"12px 16px",display:"flex",alignItems:"center",gap:10}}>
            <span aria-hidden style={{color:T.gold500,fontSize:14,lineHeight:1}}>◈</span>
            <span style={{flex:1,fontSize:13,color:T.ink2,lineHeight:1.5}}>{msg}</span>
          </div>
        );
      })()}

      {/* ── Organization ──────────────────────────────────────────────────── */}
      {section==="org"&&<div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"}}>
        <div>
          {/* FLOWS-2: the name is editable here (settings/OrgNameCard.jsx says why it vanished) */}
          <OrgNameCard key={auth?.org?.id||"org"} org={auth?.org||{}} isAdmin={isAdmin} isReadOnly={isReadOnly} onSaved={refreshOrg}/>
          {auth?.org?.mission&&<div style={{fontSize:12,color:T.ink3,marginTop:4,lineHeight:1.5}}>{auth.org.mission}</div>}
        </div>
      </div>}

      {/* FIX-84 item 5: the time zone sits with the organization's name (it was under Giving pages, where nobody found it). */}
      {section==="org"&&<div style={{marginTop:20}}><TimezoneCard orgId={auth?.org?.id} isAdmin={isAdmin} isReadOnly={isReadOnly} focused={wantFocus==="timezone"} useMailSentence={useMailSentence}/></div>}

      {/* FIX-1 D — the organisation's own people: staff and board. */}
      {section==="org"&&<StaffBoardList onNavigate={onNavigate}/>}
      {/* ONBOARD-1 — the same "Set up Steward for me" a new org lands on. */}
      {section==="org"&&isAdmin&&<div data-testid="settings-setup-door" style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"18px 24px",marginTop:16,display:"flex",gap:14,alignItems:"center",flexWrap:"wrap"}}>
        <div style={{flex:"1 1 260px"}}>
          <div style={{fontSize:14.5,fontWeight:700,color:T.ink}}>Set up Steward for me</div>
          <div style={{fontSize:12.5,color:T.ink3,marginTop:3,lineHeight:1.5}}>Hand Steward your donor files and your website. It shows its plan first, and every step can be undone.</div>
        </div>
        <a href="/setup" style={{background:T.greenDk,color:T.onFill,borderRadius:10,padding:"9px 15px",fontSize:13,fontWeight:700,textDecoration:"none"}}>Open setup</a>
      </div>}

      {/* REPORTS-3 — who gets the board pack, directly under the staff and
          board list it is about. It belongs on this tab and not beside the
          giving pages, which is where it first landed by following the wrong
          card's pattern: the browser walk found it missing from Organization
          and sitting under Giving Pages instead. */}
      {section==="org"&&<div style={{marginTop:16}}>
        <BoardPackRecipientsCard orgId={auth?.org?.id} isAdmin={isAdmin} isReadOnly={isReadOnly}
          focused={wantFocus==="board-pack"} onNavigate={onNavigate}/>
      </div>}

      {/* Moved from Account by SETTINGS-1: the setup card and other income are the organization's. */}
      {section==="org"&&isAdmin&&<OtherIncomeCard orgId={auth?.org?.id}/>}
      {section==="org"&&<SettingsSetup onNavigate={onNavigate}/>}

      {/* ── Team ──────────────────────────────────────────────────────────── */}
      {section==="team"&&<div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"}}>
        <div style={{display:"flex",flexWrap:"wrap",gap:"8px 12px",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
          <SectionLabel>Team Members</SectionLabel>
          {isAdmin&&<ViewerExports/>}{isAdmin&&<button onClick={()=>setShowInvite(true)} style={{background:T.green,border:"none",borderRadius:8,padding:"7px 14px",color:T.onFill,fontSize:12,fontWeight:700,cursor:"pointer"}}>+ Invite Staff</button>}
        </div>
        {billing&&!billing.isTrial&&billing.limits?.seats!==999999999&&billing.usage?.seats>=billing.limits?.seats&&(
          <div style={{background:T.ground,border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 14px",marginBottom:14,fontSize:12,color:T.ink3,display:"flex",alignItems:"center",justifyContent:"space-between",gap:12}}>
            <span>You're using all {countLabel(billing.limits.seats, "seat")}.</span>
            <button type="button" data-testid="team-plan-link" onClick={()=>setSection("billing")} style={{background:"none",border:"none",padding:0,fontFamily:"inherit",fontSize:12,color:T.greenText,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap"}}>See your plan →</button>
          </div>
        )}
        {team.map((m,i)=>(
          <div key={m.id} data-testid="team-row" style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:12,padding:"12px 0",borderBottom:i<team.length-1?"1px solid "+T.bg3:"none"}}>
            <div style={{width:36,height:36,borderRadius:"50%",background:T.bg2,display:"flex",alignItems:"center",justifyContent:"center",fontSize:14,fontWeight:700,color:T.ink,flexShrink:0}}>
              {(m.name?.[0]||"U").toUpperCase()}
            </div>
            <div style={{flex:"1 1 180px",minWidth:0}}>{/* FIX-85: on a phone the name keeps its own line and the rest wraps under it */}
              <div style={{fontSize:13,fontWeight:600,color:T.ink}}>{m.name}{m.id===auth?.user?.id&&<span style={{fontSize:11,color:T.ink3,marginLeft:6}}>(you)</span>}</div>
              <div style={{fontSize:11,color:T.ink3,marginTop:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{m.email}</div>
            </div>
            <Pill label={roleWord(m.role)+(m.member?" · joined from another org":"")} color={m.role==="admin"?T.ink:T.ink3}/>
            <MajorGiftsCheckbox m={m} isAdmin={isAdmin} setTeam={setTeam}/>{/* PROSPECT-1 (settings/MajorGiftsCheckbox.jsx) */}
            <SeesSelect m={m} isAdmin={isAdmin} setTeam={setTeam}/>{/* ACCESS-2 */}
            {auth?.user?.role==="admin"&&m.id!==auth?.user?.id&&(
              /* BUILD-75 C.3 — soft-detach: revokes their sessions, frees their
                 seat, unassigns their portfolio; everything they authored keeps
                 their name. Quiet terracotta outline per the destructive-action
                 convention. */
              <button onClick={async()=>{
                if(!(await askConfirm({title:`Remove ${m.name||m.email}?`,body:"Their sign-in stops working immediately; everything they logged keeps their name. Their assigned donors return to the Directory unassigned.",yes:"Remove",danger:true})))return;
                try{
                  await apiFetch(`/users/${m.id}`,{method:"DELETE"});
                  setTeam(t=>t.filter(x=>x.id!==m.id));
                }catch(e){ alert(errorMessage(e, "Couldn't remove this person")); }
              }} style={{fontSize:12,padding:"5px 12px",borderRadius:8,border:"1px solid "+T.terra200,background:"transparent",color:T.terraText,cursor:"pointer",flexShrink:0}}>
                Remove
              </button>
            )}
          </div>
        ))}
        {team.length===0&&<div style={{fontSize:13,color:T.ink3}}>Loading…</div>}
        <InvitedList isAdmin={isAdmin} version={invVer}/>
        <WealthScoresTeamSetting isAdmin={isAdmin}/>{/* WEALTH-1: "Everyone on the team can see Wealth Scores" */}
        <RoleTable isAdmin={isAdmin}/>{/* POLISH-14 item 5: what each role can do */}
      </div>}

      {/* ── FIX-13 Part 5 · Connections, the one page ─────────────────────────
          What Integrations held is on it: Payments is the Stripe card's
          Manage, the BCC card and the inbox card are under Email and calendar,
          "Where giving comes in" opens from the Giving cards, API keys is a
          card under Build your own. The QR code and the embed form are not
          connections and moved to Fundraising, Giving pages and forms. */}
      {section==="connections"&&<ConnectionsPage isReadOnly={isReadOnly} isAdmin={isAdmin} onNavigate={onNavigate} onHeading={setHeading}
        focus={wantFocus} stripe={stripe} stripeLoading={stripeLoading} stripeSaid={stripeSaid} onConnectStripe={connectStripe}
        paymentsPanel={<>
      <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"}}>
        <SectionLabel>Payments</SectionLabel>
        {stripe?.connected?(
          <div style={{display:"flex",alignItems:"center",gap:14,flexWrap:"wrap"}}>
            <div style={{display:"flex",alignItems:"center",gap:8,background:T.wash,border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 16px"}}>
              <div>
                <div style={{fontSize:13,fontWeight:700,color:T.greenText}}>Stripe: <FlowWord kind="own_stripe" testid="settings-stripe-flow" fallback="connected"/></div>
                <div style={{fontSize:11,color:T.greenText,marginTop:1}}>Account: {stripe.accountId}</div>
              </div>
            </div>
            <div style={{fontSize:12,color:T.ink3}}>{stripe.connectedAt?`Linked ${displayOrgDate(stripe.connectedAt)}`:""}</div>
          </div>
        ):stripe?.onboardingStarted?(
          <div data-testid="stripe-unfinished" style={{display:"flex",alignItems:"center",gap:16,flexWrap:"wrap"}}>
            <div style={{flex:1,minWidth:200}}>
              <div style={{fontSize:13,fontWeight:700,color:T.ink,marginBottom:4}}>{stripe.checked?"Stripe setup isn't finished":"Steward couldn't check with Stripe just now"}</div>
              <div style={{fontSize:13,color:T.ink2}}>{stripe.checked
                ?"Your Stripe account exists, but Stripe can't take donations on it until onboarding is complete. Finish it on Stripe's site; it picks up where you left off."
                :"Your Stripe account was set up on "+(stripe.connectedAt?displayOrgDate(stripe.connectedAt):"an earlier day")+". Reload this page to check again whether it can take donations."}</div>
            </div>
            {isAdmin&&stripe.checked&&<button onClick={connectStripe} disabled={stripeLoading}
              style={{background:T.green,border:"none",borderRadius:10,padding:"10px 20px",color:T.onFill,fontSize:13,fontWeight:700,cursor:"pointer",opacity:stripeLoading?0.7:1,flexShrink:0}}>
              {stripeLoading?"Opening…":"Finish setting up Stripe →"}
            </button>}
          </div>
        ):(
          <div style={{display:"flex",alignItems:"center",gap:16,flexWrap:"wrap"}}>
            <div style={{flex:1,minWidth:200}}>
              <div style={{fontSize:13,color:T.ink2,marginBottom:4}}>Set up Stripe to accept online donations directly from your donors. Steward creates a Stripe Express account linked to your organization, and you'll be guided through a short onboarding on Stripe's site.</div>
              <div style={{fontSize:11,color:T.ink3,marginTop:4}}>Steward never touches your money. Donors pay directly to your Stripe account.</div>
            </div>
            {isAdmin&&<button onClick={connectStripe} disabled={stripeLoading}
              style={{background:T.green,border:"none",borderRadius:10,padding:"10px 20px",color:T.onFill,fontSize:13,fontWeight:700,cursor:"pointer",opacity:stripeLoading?0.7:1,flexShrink:0}}>
              {stripeLoading?"Setting up…":"Set up Stripe →"}
            </button>}
          </div>
        )}
      </div>
        </>}
        renderGivingSources={(k,n,onChanged,only)=><GivingSourcesManager key={"sources"+n} isReadOnly={isReadOnly} isAdmin={isAdmin} autoConnect={k} onChanged={onChanged} only={only}/>}
        bccPanel={<InboundEmailCard isReadOnly={isReadOnly}/>}
        apiKeysPanel={<ApiKeysPanel isReadOnly={isReadOnly}/>}/>}

      {/* ── Giving Pages ──────────────────────────────────────────────────── */}
      {section==="giving"&&<>
        <CoverFeesCard orgId={auth?.org?.id} isAdmin={isAdmin}/>
        <GivingLevelsCard isAdmin={isAdmin} isReadOnly={isReadOnly}/>
        <GiftCheckCard isAdmin={isAdmin} isReadOnly={isReadOnly}/>
        <ProcessingRatesCard orgId={auth?.org?.id} isAdmin={isAdmin} isReadOnly={isReadOnly}/>
        <MatchingEmployersCard isAdmin={isAdmin} isReadOnly={isReadOnly}/>
        <GivingPagesManager orgSlug={orgSlug} isAdmin={isAdmin} isReadOnly={isReadOnly}/>
      </>}

      {/* ── Donor Portal — moved to its own top-level section (BUILD-54 §3).
          One home only: this tab is a pointer, never a second editor. */}
      {section==="portal"&&(
        <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"}}>
          <SectionLabel>Donor Portal</SectionLabel>
          <div style={{fontSize:13,color:T.ink3,lineHeight:1.6,marginTop:6,marginBottom:16,maxWidth:560}}>
            The Donor Portal has its own home now, portal status, theme, impact updates, and
            engagement all live under <strong style={{color:T.ink2}}>Donor Portal</strong> in the left navigation.
          </div>
          <button onClick={()=>onNavigate&&onNavigate("portal")}
            style={{background:T.gold500,border:"none",borderRadius:9,padding:"10px 18px",color:T.onBrass,fontSize:13,fontWeight:700,cursor:"pointer"}}>
            Open Donor Portal →
          </button>
        </div>
      )}

      {/* ── Customization ─────────────────────────────────────────────────── */}
      {/* FIX-2 C — this read <Card> and <SecHead>, neither of which exists in
          Settings, so the Your words tab threw and the error boundary took the
          whole of Settings with it. The same card and label every other
          Settings section draws. */}
      {/* THREAD-2b 3 — the journey builder, in Direction A. */}
      {section==="journeys"&&(
        <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"}}>
          <SectionLabel>Journeys</SectionLabel>
          <JourneyBuilder isAdmin={isAdmin} isReadOnly={isReadOnly}/>
        </div>
      )}

      {section==="words"&&(
        <div style={{background:T.bgCard,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px",marginBottom:16}}>
          <SectionLabel>Your words</SectionLabel>
          <div style={{fontSize:12.5,color:T.ink3,margin:"10px 0 14px",lineHeight:1.6}}>
            Steward uses these on your screens and in the emails it sends you. It never changes the words on a receipt, a year-end statement or your donor portal.
          </div>
          <YourWords mode="settings"/>
        </div>
      )}{section==="words"&&<TouchTypesCard isAdmin={isAdmin} isReadOnly={isReadOnly}/>}
      {section==="words"&&isAdmin&&<YourVoiceCard focused={wantFocus==="voice"}/>}
      {section==="customization"&&<>
      {/* BUILD-80 Part 10 — kept-raw values: what the migration stored that
          doesn't type, each fixable in place through the validated seam. */}
      {isAdmin&&keptRaw&&keptRaw.length>0&&(
        <div style={{background:T.white,border:"1px solid "+alpha(T.gold500, "55"),borderRadius:16,padding:"24px 28px",marginBottom:16}}>
          <SectionLabel>Values that don't match their field's type</SectionLabel>
          <div style={{fontSize:12.5,color:T.ink3,margin:"10px 0 12px",lineHeight:1.6}}>
            These came in through the one-time migration and were kept as written. Fix each in place, the corrected value is validated against the field's type before it's stored.
          </div>
          {keptRaw.slice(0,30).map(row=>(
            <div key={row.donorId+row.key} style={{display:"flex",gap:8,alignItems:"center",padding:"6px 0",borderBottom:"1px solid "+T.hair,fontSize:12.5}}>
              <span style={{minWidth:0,flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                <strong style={{color:T.ink}}>{row.donorName}</strong>
                <span style={{color:T.ink3}}> · {row.label}{row.type?` (${row.type})`:""} · </span>
                <span style={{color:T.terraText}}>"{String(row.value).slice(0,40)}"</span>
                <span style={{color:T.ink3}}>: {row.problem}</span>
              </span>
              <input defaultValue={String(row.value)} onChange={e=>setKeptRawEdits(p=>({...p,[`${row.donorId}|${row.key}`]:e.target.value}))}
                style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:6,padding:"4px 8px",fontSize:12,color:T.ink,width:140}}/>
              <button onClick={()=>fixKeptRaw(row)} disabled={isReadOnly}
                style={{background:T.green,border:"none",borderRadius:6,padding:"4px 10px",color:T.onFill,fontSize:11.5,fontWeight:700,cursor:"pointer"}}>Fix</button>
            </div>
          ))}
          {keptRaw.length>30&&<div style={{fontSize:12,color:T.ink3,marginTop:6}}>+{keptRaw.length-30} more.</div>}
        </div>
      )}
      <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
          <SectionLabel>Custom Fields</SectionLabel>
          {isAdmin&&<button onClick={openAddField} disabled={isReadOnly} title={isReadOnly?"Reactivate your subscription to make changes.":undefined} style={{background:T.green,border:"none",borderRadius:8,padding:"7px 14px",color:T.onFill,fontSize:12,fontWeight:700,cursor:isReadOnly?"not-allowed":"pointer",opacity:isReadOnly?0.45:1}}>+ Add Field</button>}
        </div>
        {/* Purpose + example + payoff (BUILD-31 Part 3): make the value obvious. */}
        <div style={{fontSize:12.5,color:T.ink3,marginBottom:14,lineHeight:1.6,background:T.bg,border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 12px"}}>
          Extra data specific to your org, e.g. <strong style={{color:T.ink2}}>Board Connection</strong>, <strong style={{color:T.ink2}}>Matching Employer</strong>, or a gift's <strong style={{color:T.ink2}}>Appeal Code</strong>. Fields show on <strong style={{color:T.ink2}}>each record</strong>, can be filled by <strong style={{color:T.ink2}}>imports</strong>, and each is a column in your <strong style={{color:T.ink2}}>CSV export</strong>.
        </div>
        <div style={{display:"flex",gap:6,marginBottom:12}}>
          {["donor","gift"].map(en=>(
            <button key={en} aria-pressed={cfEntity===en} onClick={()=>setCfEntity(en)}
              style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"6px 14px",fontSize:12,fontWeight:700,color:T.ink2,cursor:"pointer",...activeMark(cfEntity===en,"bottom")}}>
              {en==="donor"?"Donor fields":"Gift fields"}
            </button>
          ))}
        </div>
        {(()=>{
          const live=customFields[cfEntity].filter(f=>!f.archivedAt);
          const archived=customFields[cfEntity].filter(f=>!!f.archivedAt);
          return <>
            {live.length===0&&<div style={{fontSize:12.5,color:T.ink3,padding:"8px 0"}}>No {cfEntity} fields yet.{isAdmin?" Add your first above.":""}</div>}
            {live.map((f,i)=>(
              <div key={f.id}
                style={{display:"flex",alignItems:"center",gap:12,padding:"11px 0 11px 10px",borderBottom:i<live.length-1?"1px solid "+T.bg3:"none",borderLeft:"3px solid "+T.bg3,transition:"border-color 0.15s",marginLeft:-10}}
                onMouseEnter={e=>e.currentTarget.style.borderLeftColor=T.mark}
                onMouseLeave={e=>e.currentTarget.style.borderLeftColor=T.bg3}>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:13,fontWeight:600,color:T.ink}}>{f.label}</div>
                  <div style={{fontSize:11,color:T.ink3,marginTop:2}}>{CF_TYPE_LABELS[f.type]||f.type}{(f.type==="select"||f.type==="multi_select")&&f.options?.length?`: ${f.options.slice(0,8).join(", ")}${f.options.length>8?` (+${f.options.length-8} more)`:""}`:""}
                    {f.createdSource&&f.createdSource!=="legacy-migration"?` · created during ${f.createdSource}${f.createdByName?` by ${f.createdByName}`:""}`:""}
                  </div>
                </div>
                {isAdmin&&<div style={{display:"flex",gap:6,flexShrink:0}}>
                  <button onClick={()=>moveCfField(f,-1)} disabled={i===0} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:6,padding:"5px 8px",fontSize:11,color:T.ink2,cursor:i===0?"default":"pointer",opacity:i===0?0.4:1}}>↑</button>
                  <button onClick={()=>moveCfField(f,1)} disabled={i===live.length-1} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:6,padding:"5px 8px",fontSize:11,color:T.ink2,cursor:i===live.length-1?"default":"pointer",opacity:i===live.length-1?0.4:1}}>↓</button>
                  <button onClick={()=>openEditField(f)} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:6,padding:"5px 10px",fontSize:11,fontWeight:600,color:T.ink2,cursor:"pointer"}}>Edit</button>
                  <button onClick={()=>archiveCfField(f)} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:6,padding:"5px 10px",fontSize:11,fontWeight:600,color:T.ink2,cursor:"pointer"}}
                    title="Hides this field from records, imports and exports. Every saved value is kept and comes back if you restore the field.">Archive</button>
                </div>}
              </div>
            ))}
            {archived.length>0&&(
              <div style={{marginTop:14}}>
                <button onClick={()=>setCfShowArchived(v=>!v)} style={{background:"none",border:"none",padding:0,fontSize:12,fontWeight:600,color:T.ink3,cursor:"pointer"}}>
                  {cfShowArchived?"▾":"▸"} Archived ({archived.length})
                </button>
                {cfShowArchived&&archived.map(f=>(
                  <div key={f.id} style={{display:"flex",alignItems:"center",gap:12,padding:"9px 0 9px 10px",marginLeft:-10,borderLeft:"3px solid "+T.bg3,opacity:0.7}}>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:13,fontWeight:600,color:T.ink2}}>{f.label}</div>
                      <div style={{fontSize:11,color:T.ink3,marginTop:2}}>{CF_TYPE_LABELS[f.type]||f.type} · archived, values kept</div>
                    </div>
                    {isAdmin&&<button onClick={()=>restoreCfField(f)} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:6,padding:"5px 10px",fontSize:11,fontWeight:600,color:T.ink2,cursor:"pointer",flexShrink:0}}>Restore</button>}
                  </div>
                ))}
              </div>
            )}
          </>;
        })()}
      </div>

      {/* ── Impact Metrics ────────────────────────────────────────────────── */}
      <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
          <SectionLabel>Impact Metrics</SectionLabel>
          {isAdmin&&<button onClick={openAddMetric} disabled={isReadOnly} title={isReadOnly?"Reactivate your subscription to make changes.":undefined} style={{background:T.white,border:"1.5px solid "+T.ink,borderRadius:8,padding:"6px 13px",color:T.ink,fontSize:12,fontWeight:700,cursor:isReadOnly?"not-allowed":"pointer",opacity:isReadOnly?0.45:1}}>+ Add Metric</button>}
        </div>
        {/* Purpose + example + payoff (BUILD-31 Part 3): make the value obvious. */}
        <div style={{fontSize:12.5,color:T.ink3,marginBottom:14,lineHeight:1.6,background:T.bg,border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 12px"}}>
          Turn a donor's cumulative giving into a concrete outcome, e.g. <strong style={{color:T.ink2}}>"$100 = 40 meals served"</strong> or <strong style={{color:T.ink2}}>"$250 = a week of after-school tutoring"</strong>. These appear in <strong style={{color:T.ink2}}>milestone thank-you emails</strong> and each donor's <strong style={{color:T.ink2}}>Impact Summary PDF</strong>, so a major donor sees exactly what their giving funded.{impactMetrics.length===0?" Add your first below.":""}
        </div>
        {impactMetrics.map((m,i)=>(
          <div key={m.id}
            style={{display:"flex",alignItems:"center",gap:12,padding:"11px 0 11px 10px",borderBottom:i<impactMetrics.length-1?"1px solid "+T.bg3:"none",borderLeft:"3px solid "+T.bg3,transition:"border-color 0.15s",marginLeft:-10}}
            onMouseEnter={e=>e.currentTarget.style.borderLeftColor=T.mark}
            onMouseLeave={e=>e.currentTarget.style.borderLeftColor=T.bg3}>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:13,fontWeight:600,color:T.ink}}>{m.name}{m.active===false&&<span style={{marginLeft:5,fontSize:10,color:T.ink3,fontWeight:400}}>inactive</span>}</div>
              <div style={{fontSize:11,color:T.ink3,marginTop:2}}>{`Every $${Number(m.dollar_threshold).toLocaleString("en-US")}. A donor at that amount reads: “${impactExample(m.outcome_template, m.dollar_threshold)}”`}</div>
            </div>
            {isAdmin&&<div style={{display:"flex",gap:6,flexShrink:0}}>
              <button onClick={()=>openEditMetric(m)} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:6,padding:"5px 10px",fontSize:11,fontWeight:600,color:T.ink2,cursor:"pointer"}}>Edit</button>
              <button onClick={()=>deleteImMetric(m.id)} style={{background:T.terra100,border:"1px solid "+T.terra200,borderRadius:6,padding:"5px 10px",fontSize:11,fontWeight:600,color:T.terraText,cursor:"pointer"}}>Delete</button>
            </div>}
          </div>
        ))}
      </div>
      </>}

      {/* ── Tax Receipts ──────────────────────────────────────────────────── */}
      {section==="receipts"&&<TaxReceiptsManager orgId={auth?.org?.id} isAdmin={isAdmin} isReadOnly={isReadOnly} focus={wantFocus}/>}
      {/* SETTINGS-1: the Brand kit's cards, sorted into tabs. Each tab saves its own boxes. */}
      {section==="brandkit"&&tab==="signs"&&signer&&signer.missing&&<div data-testid="signer-missing" style={{background:T.wash,borderLeft:"3px solid "+T.mark,padding:"14px 16px",fontSize:14.5,color:T.ink,lineHeight:1.5}}>
        <strong>No one signs your letters yet.</strong><div>{waitingWords(signer)}</div></div>}
      {section==="brandkit"&&tab==="logo"&&<BrandingManager orgId={auth?.org?.id} isAdmin={isAdmin} isReadOnly={isReadOnly}/>}
      {section==="brandkit"&&tab!=="photos"&&<BrandKitManager key={tab} part={tab} isAdmin={isAdmin} isReadOnly={isReadOnly}/>}
      {section==="brandkit"&&tab==="address"&&<QuestionsEmail isAdmin={isAdmin} isReadOnly={isReadOnly}/>}
      {section==="brandkit"&&tab==="photos"&&<Suspense fallback={null}><MediaLibrary/></Suspense>}

      {/* ── Your preferences: hers alone, one tab each ─────────────────────── */}
      {section==="preferences"&&tab==="profile"&&<><div style={card}>
        <SectionLabel>Your account</SectionLabel>
        <div style={{display:"flex",alignItems:"center",gap:16,marginBottom:0}}>
          <div style={{width:52,height:52,borderRadius:"50%",background:T.bg2,border:"2px solid "+T.bg3,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20,fontWeight:700,color:T.ink,flexShrink:0}}>
            {(userName[0]||"U").toUpperCase()}
          </div>
          <div>
            <div style={{fontSize:18,fontWeight:700,color:T.ink,letterSpacing:"-0.01em"}}>{userName}</div>
            <div style={{fontSize:13,color:T.ink3,marginTop:2}}>{userEmail}</div>
            <div style={{marginTop:6}}><Pill label={userRole} color={userRole==="admin"?T.ink:T.ink3}/></div>
          </div>
        </div>
      </div>
      <MyProfile isReadOnly={isReadOnly}/>
      {/* On-brand Account panel (BUILD-31 Part 2.3): plain white/cream section,
          ink label, sign-out as a quiet outline in ink: signing out destroys nothing,
          so it carries no red (FIX-85). Terms/Privacy are ordinary links. */}
      <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"}}>
        <SectionLabel>Account</SectionLabel>
        <button onClick={logout} style={{background:"none",border:"1px solid "+T.bg3,borderRadius:8,padding:"9px 18px",color:T.ink,fontSize:13,fontWeight:600,cursor:"pointer"}}>
          Sign out
        </button>
        <div style={{marginTop:20,display:"flex",gap:20}}>
          <a href="/terms" target="_blank" rel="noopener noreferrer" style={{fontSize:12,color:T.ink3,textDecoration:"none",borderBottom:"1px solid "+T.bg3}}>Terms of Service</a>
          <a href="/privacy" target="_blank" rel="noopener noreferrer" style={{fontSize:12,color:T.ink3,textDecoration:"none",borderBottom:"1px solid "+T.bg3}}>Privacy Policy</a>
        </div>
      </div>
      </>}
      {section==="preferences"&&tab==="myemail"&&<MyEmailPanel isAdmin={isAdmin}/>}
      {section==="preferences"&&tab==="notifications"&&<><PhoneAlerts onNavigate={onNavigate} isReadOnly={isReadOnly}/><BellNotices/></>}
      {section==="preferences"&&tab==="appearance"&&<AppearancePage/>}
      {section==="preferences"&&tab==="yourmenu"&&menu&&<div style={card}><CustomizeNavBody {...menu}/></div>}
      {section==="preferences"&&tab==="signin"&&<SecurityPanel isAdmin={isAdmin} part="mine"/>}

      {/* ── Your Data ─────────────────────────────────────────────────────── */}

      {section==="imports"&&<ImportsDrop isReadOnly={isReadOnly}><BringInAFile onNavigate={onNavigate} isReadOnly={isReadOnly}/><MoveCard isReadOnly={isReadOnly}/><AddPhotos isReadOnly={isReadOnly}/><VerificationSheets start isReadOnly={isReadOnly}/><ImportsHistory/><SavedMappings isReadOnly={isReadOnly}/><TrashLink isAdmin={isAdmin} onNavigate={onNavigate} lead="People you deleted, with Restore and Empty trash, are in " style={{padding:"4px 4px 12px"}}/></ImportsDrop>}
      {section==="trash"&&<EmptyTrash isAdmin={isAdmin} isReadOnly={isReadOnly}/>}

      {/* ── Audit log ─────────────────────────────────────────────────────── */}
      {section==="audit"&&(isAdmin
        ? <AuditLog onNavigate={onNavigate}/>
        : <div data-testid="settings-audit-admins" style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px",fontSize:13,color:T.ink3}}>
            The audit log is available to your organization's admins.
          </div>)}

      {/* TRUST-2 — the data agreement, once an attorney has read it and it is published. */}
      {section==="privacy"&&<DpaDownload/>}
      {section==="privacy"&&<PrivacyPanel isAdmin={isAdmin} isReadOnly={isReadOnly} onNavigate={onNavigate} aiStatus={aiStatus}/>}
      {(section==="menu"||section==="majorgifts")&&isAdmin&&<MenuSection section={section} isReadOnly={isReadOnly}/>}
      {section==="automatic"&&<MailTypesSettings onNavigate={onNavigate}/>}
      {section==="going-out"&&<GoingOut onNavigate={onNavigate} isReadOnly={isReadOnly}/>}
      {section==="atlas"&&<AtlasSettings isAdmin={isAdmin} isReadOnly={isReadOnly} onNavigate={onNavigate}/>}

      {section==="data"&&<>
      <DataSectionTop isAdmin={isAdmin} onNavigate={onNavigate}/>
      <div style={{background:T.white,border:"1px solid "+T.bg3,borderLeft:"3px solid "+T.gold500,borderRadius:16,padding:"24px 28px"}}>
        <SectionLabel>Export your data</SectionLabel>
        <div style={{fontSize:15,fontWeight:700,color:T.ink,marginBottom:6}}>Your data is yours.</div>
        <div style={{fontSize:13,color:T.ink3,marginBottom:6,lineHeight:1.6,maxWidth:520}}>
          Export everything as CSV anytime, including if you cancel. One zip of spreadsheet-ready files: donors (with your custom fields), gifts, interactions, grants, pledges, recurring gifts, giving pages, receipts, and more.
        </div>
        <div style={{fontSize:12,color:T.ink3,marginBottom:18}}>{isAdmin?"CSV opens anywhere; JSON is the machine-readable copy of the same data.":"Exporting all of your organization's data is something your admins do. Ask one of them for a copy."}</div>
        <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
          {isAdmin&&<button onClick={exportCsv} disabled={exportingCsv}
            style={{background:T.gold500,color:T.onBrass,border:"none",borderRadius:8,padding:"10px 22px",fontSize:13,fontWeight:700,cursor:exportingCsv?"not-allowed":"pointer",opacity:exportingCsv?0.7:1}}>
            {exportingCsv?"Building export…":"Export all data (CSV)"}
          </button>}
          {isAdmin&&<button onClick={exportData} disabled={exporting}
            style={{background:"transparent",color:T.ink,border:"1px solid "+T.bg3,borderRadius:8,padding:"10px 22px",fontSize:13,fontWeight:700,cursor:exporting?"not-allowed":"pointer",opacity:exporting?0.7:1}}>
            {exporting?"Building export…":"Export as JSON"}
          </button>}
        </div>

        {csvErr&&<div role="alert" data-testid="csv-export-error"
          style={{marginTop:14,fontSize:13,color:T.terraText,background:T.terra100,border:"1px solid "+T.terra200,borderRadius:9,padding:"10px 13px",lineHeight:1.6}}>
          {csvErr}
        </div>}

        {csvExport&&<div role="status" data-testid="csv-export-done"
          style={{marginTop:14,background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"14px 16px",maxWidth:560}}>
          <div style={{fontSize:14,fontWeight:700,color:T.ink,marginBottom:4}}>Your export is ready.</div>
          <div style={{fontSize:13,color:T.ink3,lineHeight:1.6,marginBottom:10}}>
            {csvExport.name} · {Math.max(1,Math.round(csvExport.bytes/1024)).toLocaleString()} KB.
            It should be in your downloads. If your browser blocked it, take it here.
          </div>
          <button type="button" onClick={()=>saveFile(csvExport.blob,csvExport.name)} data-testid="csv-export-link"
            style={{border:"none",cursor:"pointer",fontFamily:"inherit",display:"inline-block",background:T.greenDk,color:T.onFill,borderRadius:8,padding:"8px 16px",fontSize:13,fontWeight:700}}>
            Download it again
          </button>
          <ExportManifest manifest={csvExport.manifest}/>
        </div>}
      </div>

      {/* BUILD-96 Part 3 — THE SUBPROCESSOR, SAID IN THE ORGANISATION'S OWN
          SETTINGS. Two features send this organisation's data to Anthropic: a
          photograph of a cheque, and the rows the agent drafts from. That is a
          disclosure, not a feature description, so it lives beside the export
          and the sample data rather than in a help article — and it comes with
          the switch, because "our board does not want donor images leaving the
          building" is a legitimate answer that needs somewhere to live.

          Shown only when a key is CONFIGURED. Offering an organisation a
          switch for something Steward cannot do either way is a setting that
          means nothing. */}
      {aiStatus&&aiStatus.configured&&(
        <div data-testid="settings-ai-disclosure"
          style={{background:T.white,border:"1px solid "+T.bg3,borderLeft:"3px solid "+T.gold500,borderRadius:16,padding:"20px 24px"}}>
          <SectionLabel>Reading and drafting</SectionLabel>
          <div style={{fontSize:13,color:T.ink3,marginBottom:14,lineHeight:1.6,maxWidth:560}}>
            Steward&apos;s AI features send what each one needs to Anthropic: check photographs to suggest an
            amount, and your records for drafts, briefs, scores, board summaries and Ask Steward, your grant library pieces for a grant section draft, and the words you write to build a report. Voice memos
            are transcribed by OpenAI, which receives the recording only. Nothing is entered or sent until
            you confirm it. This one switch covers all of them.
          </div>
          <div style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
            <button data-testid="settings-ai-toggle"
              onClick={()=>toggleAi(!aiStatus.enabled)} disabled={!isAdmin||aiSaving}
              style={{background:aiStatus.enabled?T.gold500:"transparent",color:aiStatus.enabled?T.onBrass:T.ink,
                      border:aiStatus.enabled?"none":"1px solid "+T.bg3,borderRadius:8,padding:"8px 18px",
                      fontSize:13,fontWeight:700,cursor:(!isAdmin||aiSaving)?"not-allowed":"pointer",
                      opacity:(!isAdmin||aiSaving)?0.6:1}}>
              {aiSaving?"Saving…":aiStatus.enabled?"On":"Off"}
            </button>
            <span style={{fontSize:12.5,color:T.ink3}}>
              {aiStatus.enabled
                ? "Turn this off and Steward sends nothing to Anthropic or OpenAI. Check photographs still attach to each line."
                : "AI is turned off for your organization. Check photographs still attach to each line, and nothing is sent to Anthropic or OpenAI."}
            </span>
          </div>
          {!isAdmin&&(
            <div style={{fontSize:12,color:T.ink3,marginTop:10}}>Only an admin can change this.</div>
          )}
        </div>
      )}

      {sampleStatus&&(
        <div style={{background:T.white,border:"1px solid "+T.bg3,borderLeft:"3px solid "+T.gold500,borderRadius:16,padding:"20px 24px"}}>
          <SectionLabel>Demo Data</SectionLabel>
          <div style={{fontSize:13,color:T.ink3,marginBottom:14,lineHeight:1.6}}>
            Instantly populate this workspace with a realistic sample dataset, 25 donors across every stage, gifts, grants, events, campaigns, and tasks, so you can explore every feature without entering real data first.
          </div>
          {sampleStatus.hasSampleData?(
            <div style={{display:"flex",alignItems:"center",gap:14,flexWrap:"wrap"}}>
              <span style={{fontSize:13,color:T.ink3,background:T.bg,borderRadius:8,padding:"6px 12px"}}>{sampleStatus.sampleDonorCount} sample donors loaded</span>
              <button onClick={clearSampleData} disabled={sampleClearing}
                style={{background:T.terra100,color:T.terraText,border:"1px solid "+T.terra200,borderRadius:8,padding:"8px 16px",fontSize:13,fontWeight:600,cursor:sampleClearing?"not-allowed":"pointer",opacity:sampleClearing?0.7:1}}>
                {sampleClearing?"Clearing…":"Clear sample data"}
              </button>
            </div>
          ):(
            <button onClick={loadSampleData} disabled={sampleLoading}
              style={{background:T.gold500,color:T.onBrass,border:"none",borderRadius:8,padding:"10px 20px",fontSize:13,fontWeight:700,cursor:sampleLoading?"not-allowed":"pointer",opacity:sampleLoading?0.7:1}}>
              {sampleLoading?"Loading sample data…":"Load sample data"}
            </button>
          )}
        </div>
      )}
      </>}

      {/* ── Account ───────────────────────────────────────────────────────── */}
      {/* ── SEC-1 · Security ─────────────────────────────────────────────── */}
      {section==="security"&&<div style={{...card,fontSize:14,color:T.ink,lineHeight:1.55}}>Your own two-factor, password and signed-in browsers have their own page.
        <RecordLink to={hrefOf("preferences","signin")} onOpen={()=>setSection("preferences","signin")} data-testid="security-mine-link" style={{display:"block",width:"fit-content",marginTop:8,color:T.greenText,fontWeight:700}}>Open your Sign-in →</RecordLink></div>}
      {section==="security"&&<SecurityPanel isAdmin={isAdmin} part="org"/>}
      {/* FIX-57: whether Steward support may open this account. */}
      {section==="security"&&isAdmin&&<SupportAccessCard/>}

      {/* ── Sending address: the organization's own address, and the one that logs what she sends (FIX-11 Part 5) ── */}
      {section==="sending"&&<>{isAdmin&&<SendingDomainCard/>}<BccAddressCard/></>}
      {/* HONEST-2 item 3 (W-1126-Integrations-03): Billing is its own section. "Choose a plan" sent her to
          the public pricing page and back to Organization; every plan link in the app comes here now. */}
      {section==="billing"&&!isAdmin&&<div data-testid="settings-billing-admins" style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px",fontSize:14,color:T.ink}}>Billing is open to your organization's admins.</div>}
      {section==="billing"&&isAdmin&&<>
      <div data-testid="settings-billing" hidden={userRole===VIEWER} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:16,padding:"24px 28px"}}>
        <SectionLabel>Billing</SectionLabel>
        {billing ? (
          <div style={{display:"flex",flexDirection:"column",gap:16}}>
            <div style={{display:"flex",gap:24,flexWrap:"wrap"}}>
              <div>
                <div style={{fontSize:11,fontWeight:700,color:T.ink3,marginBottom:4}}>Current Plan</div>
                {/* FIX-4 6 — THE PLAN'S NAME, with the donor count under it.
                    This printed the raw plan value capitalised, so a new org
                    read "T5000 monthly" on the screen that answers "what am I
                    paying for". */}
                <div style={{display:"flex",alignItems:"center",gap:8}}>
                  {/* ORDER-3: the plan line is the server's (shared/pricing.js planLine), the same function as Band below. */}
                  <span data-testid="billing-plan-name" style={{fontSize:15,fontWeight:700,color:T.ink,textTransform:(billing.planLine&&billing.planLine.name)||planDisplayName(billing.plan)?"none":"capitalize"}}>
                    {(billing.planLine&&billing.planLine.name)||planDisplayName(billing.plan)||billing.plan||"Trial"}
                  </span>
                  {(()=>{const m=BILLING_STATUS_META[billing.subscriptionStatus]||BILLING_STATUS_META.trialing; return (
                  <span style={{fontSize:11,fontWeight:700,padding:"2px 8px",borderRadius:99,background:m.bg,color:m.color,border:"1px solid "+m.border}}>
                    {m.label}
                  </span>
                  );})()}
                </div>
                {((billing.planLine&&billing.planLine.cadence)||planDisplayBand(billing.plan))&&(
                  <div data-testid="billing-plan-band" style={{fontSize:12,color:T.ink3,marginTop:2}}>{(billing.planLine&&billing.planLine.cadence)||planDisplayBand(billing.plan)}</div>
                )}
              </div>
              {/* BUILD-90 90b — THE DATE, WHERE SHE LOOKS FOR IT. The same
                  date Checkout showed her and the same one the seven-day
                  reminder names, because all three are built from
                  orgs.trial_ends_at through closeLink.js. A date approaching
                  is not a danger, so it is BRASS, not red (THE DESIGN RULE). */}
              {billing.subscriptionStatus==="trialing"&&billing.trialEndsAt&&(
                <div>
                  <div style={{fontSize:11,fontWeight:700,color:T.ink3,marginBottom:4}}>First Charge</div>
                  <div style={{fontSize:14,fontWeight:600,color:billing.trialDaysLeft<=7?T.brassText:T.ink}}>
                    {billing.trialEndsDay||new Date(billing.trialEndsAt).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"})}
                    {billing.trialDaysLeft!=null&&<span style={{fontSize:12,color:T.ink3,fontWeight:400,marginLeft:6}}>({billing.trialDaysLeft} days left)</span>}
                  </div>
                </div>
              )}
              {billing.payBy==="check"&&(
                <div data-testid="billing-pay-by-check">
                  <div style={{fontSize:11,fontWeight:700,color:T.ink3,marginBottom:4}}>How You Pay</div>
                  <div style={{fontSize:14,fontWeight:600,color:T.ink}}>Paying by check</div>
                </div>
              )}
              {billing.payBy!=="check"&&billing.cardLast4&&(
                <div>
                  <div style={{fontSize:11,fontWeight:700,color:T.ink3,marginBottom:4}}>Card On File</div>
                  <div style={{fontSize:14,fontWeight:600,color:T.ink}}><span style={{textTransform:"capitalize"}}>{billing.cardBrand||"Card"}</span> ending {billing.cardLast4}</div>
                </div>
              )}
            </div>
            {/* PRICING-1 — band, records and how they are counted, price, next
                charge, setup fee; the band note waits here for the owner's yes. */}
            <BillingBand billing={billing} isAdmin={isAdmin} onChanged={()=>apiFetch("/billing/status").then(setBilling).catch(()=>{})}/>
            {billing.trialCanceled&&(
              <div data-testid="settings-trial-canceled" style={{fontSize:13,color:T.ink,lineHeight:1.55,background:T.bg,border:`1px solid ${T.hair}`,borderRadius:10,padding:"12px 14px",display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
                <span style={{flex:1,minWidth:200}}><strong>{billing.trialCanceledSentence}</strong> Everything stays open until then.</span>
                {isAdmin&&<button data-testid="settings-keep-steward" onClick={keepSteward} disabled={keepBusy} style={{background:T.greenMid,border:"none",borderRadius:8,padding:"9px 18px",color:T.onFill,fontSize:13,fontWeight:700,cursor:keepBusy?"wait":"pointer",opacity:keepBusy?0.7:1}}>{keepBusy?"Opening checkout...":"Keep Steward"}</button>}
                {keepNote&&<div role="status" data-testid="settings-keep-note" style={{flex:"1 1 100%"}}>{keepNote}</div>}
              </div>
            )}
            {keepNote&&!billing.trialCanceled&&<div role="status" data-testid="settings-keep-note" style={{fontSize:13,color:T.ink,lineHeight:1.55}}>{keepNote}</div>}
            {billing.firstChargeSentence&&(
              <div style={{fontSize:13,color:T.ink,lineHeight:1.55,background:T.bg,border:`1px solid ${T.hair}`,borderRadius:10,padding:"12px 14px"}}>
                <strong>{billing.firstChargeSentence}</strong> Cancel any time before then and you pay nothing{billing.setupFee?.paid?" more":""}.
              </div>
            )}
            {/* ROI / impact line. BUILD-73 Part 3: it leads with what is AT RISK
                in the org's own file, next to what the plan costs — the size of
                the problem, never a claim about what Steward achieved. Click for
                the provenance breakdown + the assumption on the one estimate. */}
            {impact&&(impact.atRiskAmount>0||impact.recoveredAmount>0||impact.reengagedAmount>0||impact.watchingRecurringCount>0||impact.onlineGivingProcessed>0)&&(()=>{
              const retried=impact.recoveredAmount||0, cost=impact.planMonthlyCost, watching=impact.watchingRecurringCount||0, online=impact.onlineGivingProcessed||0;
              const returned=impact.reengagedAmount||0, returnedDonors=impact.reengagedDonorCount||0;
              const atRisk=impact.atRiskAmount||0, quiet=impact.quietDonorCount||0;
              const head=(atRisk>0&&quiet>0)
                ? <><strong style={{color:T.ink}}>{fmt(atRisk)}</strong> at risk across <strong style={{color:T.ink}}>{quiet.toLocaleString()}</strong> quiet {plural(quiet, "donor")}{cost!=null&&<> · your plan is <strong style={{color:T.ink}}>${cost}/mo</strong></>}. No platform fee, no donor tip.</>
                : watching>0
                  ? <>Steward is watching <strong style={{color:T.ink}}>{watching}</strong> recurring {plural(watching, "gift")} for failed cards, money most orgs lose silently{cost!=null&&<>, on a <strong style={{color:T.ink}}>${cost}/mo</strong> plan</>}. No platform fee, no donor tip.</>
                  : <>No platform fee, no donor tip, <strong style={{color:T.greenText}}>$0</strong> to Steward on every gift{cost!=null&&<>, on a <strong style={{color:T.ink}}>${cost}/mo</strong> plan</>}.</>;
              const brow=(label,value,note)=>(
                <div style={{display:"flex",alignItems:"baseline",justifyContent:"space-between",gap:12,padding:"7px 0",borderTop:"1px solid "+T.bg3}}>
                  <div style={{flex:1}}>
                    <div style={{fontSize:12.5,fontWeight:700,color:T.ink}}>{label}</div>
                    <div style={{fontSize:11.5,color:T.ink3,lineHeight:1.45,marginTop:1}}>{note}</div>
                  </div>
                  <div style={{fontSize:14,fontWeight:800,color:T.ink,whiteSpace:"nowrap"}}>{value}</div>
                </div>
              );
              return (
                <div style={{border:"1px solid "+T.bg3,borderLeft:"3px solid "+T.gold500,borderRadius:12,overflow:"hidden",background:T.white}}>
                  <div role="button" tabIndex={0} onClick={()=>setImpactOpen(o=>!o)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setImpactOpen(o=>!o);}}}
                    style={{display:"flex",alignItems:"center",gap:10,padding:"11px 16px",cursor:"pointer"}}>
                    <span aria-hidden style={{color:T.gold500,fontSize:14,lineHeight:1}}>◈</span>
                    <span style={{flex:1,fontSize:13,color:T.ink2,lineHeight:1.5}}>{head}</span>
                    <span style={{fontSize:11,fontWeight:700,color:T.greenText,whiteSpace:"nowrap"}}>{impactOpen?"Hide":"Details"}</span>
                  </div>
                  {impactOpen&&(
                    <div style={{padding:"2px 16px 12px",background:T.wash}}>
                      {atRisk>0&&brow("At risk right now",fmt(atRisk),
                        `Lifetime giving of ${countLabel(quiet, "donor")} with no gift in over ${quietPhrase(impact.quietSinceDays)}: lapsing or lapsed. Your file's own history: the size of the problem, measured, not anything Steward did.`)}
                      {retried>0&&brow("Failed cards, retried automatically",fmt(retried),
                        `${countLabel(impact.recoveredCount, "gift")} whose card failed and which the dunning workflow retried. Tracked per gift, attributable to a retry Steward actually ran.`)}
                      {returned>0&&brow("Gifts after a year-long gap",fmt(returned),
                        `${fmt(returned)} from ${countLabel(returnedDonors, "donor")} who gave again after a 365-day gap. A fact about your file's history, counted separately from the failed-card retries.`)}
                      {brow("Platform fees you paid Steward","$0",
                        "Donations run on your own Stripe, no platform fee, no donor tip. (Stripe's standard card fee still applies, and goes to Stripe, not to us.)")}
                      {online>0&&brow(
                        <>What you'd likely have paid elsewhere <span style={{fontSize:10,fontWeight:700,color:T.brassText}}>· estimate</span></>,
                        "~"+fmt(impact.estimatedFeesElsewhere),
                        `Estimate, assumes ~${impact.feeAssumptionPct}% in platform/processing fees a typical platform charges, on the ${fmt(online)} in online giving you processed through Steward.`)}
                    </div>
                  )}
                </div>
              );
            })()}
            {(()=>{
              // ONE canonical destination — Stripe's Customer Portal — never two
              // identically-acting buttons (BUILD-31 Part 1). The portal itself
              // handles plan change, payment method, invoices, and cancel, so a
              // single "Manage billing" is enough. Expectation-setting copy sits
              // ABOVE the action. A manual-grant plan (no Stripe subscription)
              // would open an EMPTY portal → we explain that in-app instead.
              // FIX-32: any plan but the bare trial/seed is a subscriber's plan. The
              // list used to name the legacy plans only, so an org on a current
              // band was told to "Start a subscription".
              const isSubscriber=!!billing.plan&&billing.plan!=="trial"&&billing.plan!=="seed";
              const hasSub=!!billing.hasSubscription;
              const planName=(billing.planLine&&billing.planLine.name)||planDisplayName(billing.plan)||billing.plan;
              const planLabel=planName==="Earlier plan"?"an earlier plan":planName;   // PRICING-2: no old tier name
              return (
              <div style={{display:"flex",flexDirection:"column",gap:10}}>
                <div style={{fontSize:12.5,color:T.ink3,lineHeight:1.5}}>
                  {isSubscriber&&hasSub
                    ? "Update your payment method, download invoices, or cancel, in Stripe's secure billing portal (it opens in a new tab). To change plans, talk to Steward."
                    : isSubscriber&&!hasSub
                      ? <>You're on <strong style={{color:T.ink}}>{planLabel}</strong> via a manual grant from Steward, and there's <strong style={{color:T.ink}}>no active subscription</strong> to manage. {billing.chargeLine||"Nothing charged yet."} To change plans, talk to Steward.</>
                      : "Steward's prices depend on the size of your donor file, so a plan is set up with you. Talk to Steward to start or change one."}
                </div>
                <div style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"center"}}>
                  {isSubscriber&&hasSub&&(
                    <button onClick={openBillingPortal} disabled={portalLoading} style={{background:T.greenMid,border:"none",borderRadius:8,padding:"9px 18px",color:T.onFill,fontSize:13,fontWeight:700,cursor:portalLoading?"wait":"pointer",opacity:portalLoading?0.7:1}}>
                      {portalLoading?"Opening…":"Manage billing →"}
                    </button>
                  )}
                  {!billing.trialCanceled&&(
                    <PlanTalkLink/>
                  )}
                  {/* BUILD-90 90b — cancelling takes a click, here, and does
                      not require finding the Stripe portal or ringing anybody.
                      Before the first charge it costs nothing; after one, it
                      runs to the end of the month already paid for. */}
                  {billing.canCancel&&(
                    <button onClick={cancelSubscription} disabled={cancelBusy} style={{background:"none",border:`1px solid ${T.bg3}`,borderRadius:8,padding:"9px 18px",color:T.ink,fontSize:13,fontWeight:700,cursor:cancelBusy?"wait":"pointer",opacity:cancelBusy?0.7:1}}>
                      {cancelBusy?"Cancelling…":"Cancel subscription"}
                    </button>
                  )}
                </div>
                {cancelNote&&(
                  <div role="status" style={{fontSize:12.5,color:T.ink,lineHeight:1.5}}>{cancelNote}</div>
                )}
                {portalError&&(
                  <div role="alert" style={{fontSize:12.5,color:T.terraText,lineHeight:1.5}}>
                    {portalError}{" "}
                    {portalUrl
                      ? <a href={portalUrl} target="_blank" rel="noopener noreferrer" style={{color:T.greenText,fontWeight:700,textDecoration:"underline"}}>Open billing portal →</a>
                      : <button onClick={openBillingPortal} style={{background:"none",border:"none",padding:0,color:T.greenText,fontWeight:700,cursor:"pointer",textDecoration:"underline",fontSize:12.5}}>Try again</button>}
                  </div>
                )}
              </div>
              );})()}
          </div>
        ) : (
          <div data-testid="billing-unread" style={{fontSize:13,color:T.ink3}}>{billing===false?"Your plan could not be read just now. Reload the page to try again.":"Loading billing information…"}</div>
        )}
      </div>
      <BillingInvoices isAdmin={isAdmin}/>
      </>}

      {showAddField&&(
        <Modal onClose={closeCfModal} width={440} zIndex={500} backdrop="rgba(0,0,0,0.45)" blur={false}
          padding="32px 28px" ariaLabel={editingField?"Edit field":"Add custom field"}
          dialogStyle={{borderRadius:20}}>
          <div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
              <div style={{fontSize:17,fontWeight:700,color:T.ink}}>{editingField?"Edit field":"Add custom field"}</div>
              <button onClick={closeCfModal} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:T.ink3,lineHeight:1}}>×</button>
            </div>
            <div style={{fontSize:12,fontWeight:600,color:T.ink3,marginBottom:4}}>Field label</div>
            <input value={cfForm.label} onChange={e=>setCfForm(f=>({...f,label:e.target.value}))}
              placeholder="e.g. Board Connection, Peer-to-Peer Interest"
              style={{width:"100%",boxSizing:"border-box",border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 12px",fontSize:14,color:T.ink,background:T.bg,outline:"none",marginBottom:14}}
            />
            <div style={{fontSize:12,fontWeight:600,color:T.ink3,marginBottom:4}}>Field type</div>
            <select value={cfForm.type} onChange={e=>setCfForm(f=>({...f,type:e.target.value}))} disabled={!!editingField}
              style={{width:"100%",boxSizing:"border-box",border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 12px",fontSize:14,color:T.ink,background:T.bg,outline:"none",marginBottom:editingField?4:14,opacity:editingField?0.6:1}}>
              <option value="text">Text</option>
              <option value="long_text">Long text (up to 2,000 characters)</option>
              <option value="number">Number</option>
              <option value="money">Money</option>
              <option value="date">Date</option>
              <option value="select">Select (one choice)</option>
              <option value="multi_select">Multi-select</option>
              <option value="checkbox">Yes/No (Checkbox)</option>
            </select>
            <CfTypeHelp type={cfForm.type} editing={!!editingField}/>
            {(cfForm.type==="select"||cfForm.type==="multi_select")&&(
              <div style={{marginBottom:14}}>
                <div style={{fontSize:12,fontWeight:600,color:T.ink3,marginBottom:6}}>Options</div>
                <div style={{display:"flex",gap:8,marginBottom:8}}>
                  <input value={cfOptInput} onChange={e=>setCfOptInput(e.target.value)}
                    placeholder="Add option…"
                    onKeyDown={e=>e.key==="Enter"&&(e.preventDefault(),addCfOption())}
                    style={{flex:1,border:"1px solid "+T.bg3,borderRadius:8,padding:"8px 12px",fontSize:13,color:T.ink,background:T.bg,outline:"none"}}
                  />
                  <button onClick={addCfOption} style={{background:T.green,border:"none",borderRadius:8,padding:"8px 14px",color:T.onFill,fontSize:12,fontWeight:700,cursor:"pointer"}}>Add</button>
                </div>
                <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                  {cfForm.options.map((o,i)=>(
                    <div key={i} style={{display:"flex",alignItems:"center",gap:4,background:T.bg2,border:"1px solid "+T.bg3,borderRadius:20,padding:"3px 10px 3px 10px",fontSize:12,color:T.ink}}>
                      {o}
                      <span onClick={()=>removeCfOption(i)} style={{cursor:"pointer",marginLeft:4,color:T.ink3,fontSize:14,lineHeight:1}}>×</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div style={{display:"flex",gap:10,marginTop:6}}>
              <button onClick={closeCfModal} style={{flex:1,background:T.bg,border:"1px solid "+T.bg3,borderRadius:10,padding:"10px",color:T.ink2,fontSize:13,fontWeight:600,cursor:"pointer"}}>Cancel</button>
              <button onClick={saveCfField} disabled={cfSaving||!cfForm.label.trim()} style={{flex:2,background:T.green,border:"none",borderRadius:10,padding:"10px",color:T.onFill,fontSize:13,fontWeight:700,cursor:"pointer",opacity:(cfSaving||!cfForm.label.trim())?0.7:1}}>
                {cfSaving?"Saving…":editingField?"Save changes":"Add field"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {showAddMetric&&(
        <Modal onClose={closeImModal} width={440} zIndex={500} backdrop="rgba(0,0,0,0.45)" blur={false}
          padding="32px 28px" ariaLabel={editingMetric?"Edit impact metric":"Add impact metric"}
          dialogStyle={{borderRadius:20}}>
          <div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
              <div style={{fontSize:17,fontWeight:700,color:T.ink}}>{editingMetric?"Edit impact metric":"Add impact metric"}</div>
              <button onClick={closeImModal} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:T.ink3,lineHeight:1}}>×</button>
            </div>
            <div style={{fontSize:12,fontWeight:600,color:T.ink3,marginBottom:4}}>Metric name</div>
            <input value={imForm.name} onChange={e=>setImForm(f=>({...f,name:e.target.value}))}
              placeholder="e.g. Full-Year Scholarship"
              style={{width:"100%",boxSizing:"border-box",border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 12px",fontSize:14,color:T.ink,background:T.bg,outline:"none",marginBottom:14}}
            />
            <div style={{fontSize:12,fontWeight:600,color:T.ink3,marginBottom:4}}>Cumulative giving threshold ($)</div>
            <AmountInput value={imForm.dollarThreshold} onChange={e=>setImForm(f=>({...f,dollarThreshold:e.target.value}))}
              placeholder="e.g. 2500"
              style={{width:"100%",boxSizing:"border-box",border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 12px",fontSize:14,color:T.ink,background:T.bg,outline:"none",marginBottom:14}}
            />
            <div style={{fontSize:12,fontWeight:600,color:T.ink3,marginBottom:4}}>Outcome template</div>
            <textarea value={imForm.outcomeTemplate} onChange={e=>setImForm(f=>({...f,outcomeTemplate:e.target.value}))}
              placeholder="e.g. Your ${amount} has covered {n} full-year arts program scholarships"
              rows={3}
              style={{width:"100%",boxSizing:"border-box",border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 12px",fontSize:14,color:T.ink,background:T.bg,outline:"none",marginBottom:6,fontFamily:"inherit",resize:"vertical"}}
            />
            <div style={{fontSize:11,color:T.ink3,marginBottom:20,lineHeight:1.5}}>
              Use <code>{"{amount}"}</code> for the donor's cumulative giving and <code>{"{n}"}</code> for how many times this threshold has been covered. Used to draft warm, specific milestone emails, not shown to donors verbatim.
            </div>
            <div style={{display:"flex",gap:10}}>
              <button onClick={closeImModal} style={{flex:1,background:T.bg,border:"1px solid "+T.bg3,borderRadius:10,padding:"10px",color:T.ink2,fontSize:13,fontWeight:600,cursor:"pointer"}}>Cancel</button>
              <button onClick={saveImMetric} disabled={imSaving||!imForm.name.trim()||!imForm.dollarThreshold||!imForm.outcomeTemplate.trim()} style={{flex:2,background:T.green,border:"none",borderRadius:10,padding:"10px",color:T.onFill,fontSize:13,fontWeight:700,cursor:"pointer",opacity:(imSaving||!imForm.name.trim()||!imForm.dollarThreshold||!imForm.outcomeTemplate.trim())?0.7:1}}>
                {imSaving?"Saving…":editingMetric?"Save changes":"Add metric"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {showInvite&&(
        <Modal onClose={closeInvite} width={420} zIndex={500} backdrop="rgba(0,0,0,0.45)" blur={false}
          padding="32px 28px" ariaLabel={"Invite a team member"}
          dialogStyle={{borderRadius:20}}>
          <div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
              <div style={{fontSize:17,fontWeight:700,color:T.ink}}>Invite a team member</div>
              <button onClick={closeInvite} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:T.ink3,lineHeight:1}}>×</button>
            </div>

            {!inviteResult?(
              <>
                <div style={{fontSize:12,fontWeight:600,color:T.ink3,marginBottom:4}}>Email address</div>
                <input value={invEmail} onChange={e=>setInvEmail(e.target.value)}
                  placeholder="staff@yourorg.org"
                  style={{width:"100%",boxSizing:"border-box",border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 12px",fontSize:14,color:T.ink,background:T.bg,outline:"none",marginBottom:12}}
                  onKeyDown={e=>e.key==="Enter"&&sendInvite()}
                />
                <div style={{fontSize:12,fontWeight:600,color:T.ink3,marginBottom:4}}>Role</div>
                <select value={invRole} onChange={e=>setInvRole(e.target.value)}
                  style={{width:"100%",boxSizing:"border-box",border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 12px",fontSize:14,color:T.ink,background:T.bg,outline:"none",marginBottom:16}}>
                  {ROLES.map(r=><option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </select>
                <InviteSees role={invRole} value={invAccess} onChange={setInvAccess}/>
                {invErr&&<div style={{marginBottom:12,fontSize:13,color:T.terraText,background:T.terra100,border:"1px solid "+T.terra200,borderRadius:8,padding:"8px 12px"}}>{invErr}</div>}
                <div style={{display:"flex",gap:10}}>
                  <button onClick={closeInvite} style={{flex:1,background:T.bg,border:"1px solid "+T.bg3,borderRadius:10,padding:"10px",color:T.ink2,fontSize:13,fontWeight:600,cursor:"pointer"}}>Cancel</button>
                  <button onClick={sendInvite} disabled={inviting} style={{flex:2,background:T.green,border:"none",borderRadius:10,padding:"10px",color:T.onFill,fontSize:13,fontWeight:700,cursor:"pointer",opacity:inviting?0.7:1}}>
                    {inviting?"Generating invite…":"Generate invite link"}
                  </button>
                </div>
              </>
            ):(
              <>
                <div style={{background:T.wash,border:"1px solid "+T.bg3,borderRadius:12,padding:"14px 16px",marginBottom:16}}>
                  <div style={{fontSize:13,fontWeight:700,color:T.greenText,marginBottom:4}}>
                    {inviteResult.emailSent?"Invite sent! You can also share the link below:":"Share this invite link:"}
                  </div>
                  <div style={{fontSize:12,color:T.greenText,wordBreak:"break-all",lineHeight:1.5}}>{inviteResult.link}</div>
                </div>
                {!inviteResult.emailSent&&<div style={{fontSize:12,color:T.ink3,marginBottom:14,lineHeight:1.5}}>
                  {inviteResult.emailMessage||"The invite was not emailed."} The link expires in 7 days.
                </div>}
                <div style={{display:"flex",gap:10}}>
                  <button onClick={copyLink} style={{flex:1,background:copied?T.green:T.bg,border:"1px solid "+(copied?T.greenLine:T.bg3),borderRadius:10,padding:"10px",color:copied?T.onFill:T.ink2,fontSize:13,fontWeight:600,cursor:"pointer",transition:"all 0.15s"}}>
                    {copied?"Copied!":"Copy link"}
                  </button>
                  <button onClick={closeInvite} style={{flex:1,background:T.green,border:"none",borderRadius:10,padding:"10px",color:T.onFill,fontSize:13,fontWeight:700,cursor:"pointer"}}>Done</button>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
      {upgradeModal&&<UpgradeModal open={true} onClose={()=>setUpgradeModal(null)} reason={upgradeModal.reason} current={upgradeModal.current} limit={upgradeModal.limit} plan={upgradeModal.plan}/>}
    </SettingsShell>
  );
}
