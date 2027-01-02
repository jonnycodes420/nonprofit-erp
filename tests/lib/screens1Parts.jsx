// tests/lib/screens1Parts.jsx · SCREENS-1. The cases for tests/screens1-parts.test.js:
// every part SCREENS-1 moved out of Settings.jsx, DonorImport.jsx and
// Dashboard.jsx, mounted with fake data. Bundled by esbuild into one page; the
// suite calls window.__case(name) and reads what drew.
//
// A Settings card or an import step is a component, mounted with its props.
// A part of Home is a render function Dashboard calls with what it reads
// (home/HomeLater.js); `ctx` builds that argument: the names a case gives,
// a no-op for every setter and handler, an empty style for every style.
import React from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";

import * as AppearancePage from "../../client/src/components/settings/AppearancePage.jsx";
import * as AddPhotos from "../../client/src/components/settings/AddPhotos.jsx";
import LookPage from "../../client/src/pages/looks/LookPage.jsx";   // DONOR-1
import { resolveLookTokens } from "../../shared/looks.js";   // DONOR-1
import { pageTruth } from "../../shared/lookTruth.js";   // DONOR-1
import * as AuditLog from "../../client/src/components/settings/AuditLog.jsx";
import * as BccAddressCard from "../../client/src/components/settings/BccAddressCard.jsx";
import * as BellNotices from "../../client/src/components/settings/BellNotices.jsx";   // FIX-77
import * as PhoneAlerts from "../../client/src/components/settings/PhoneAlerts.jsx";   // FIX-119
import * as BoardPackRecipientsCard from "../../client/src/components/settings/BoardPackRecipientsCard.jsx";
import * as BrandingManager from "../../client/src/components/settings/BrandingManager.jsx";
import * as CfTypeHelp from "../../client/src/components/settings/CfTypeHelp.jsx";   // LIST-4
import * as OrgNameCard from "../../client/src/components/settings/OrgNameCard.jsx";
import * as BringInAFile from "../../client/src/components/settings/BringInAFile.jsx";
import * as CoverFeesCard from "../../client/src/components/settings/CoverFeesCard.jsx";
import * as DpaDownload from "../../client/src/components/settings/DpaDownload.jsx";
import * as EmptyTrash from "../../client/src/components/settings/EmptyTrash.jsx";
import * as TrashList from "../../client/src/components/settings/TrashList.jsx";
import * as ExportManifest from "../../client/src/components/settings/ExportManifest.jsx";   // HONEST-13
import * as PrivacyAi from "../../client/src/components/settings/PrivacyAi.jsx";   // HONEST-13
import * as ErasedRecords from "../../client/src/components/settings/ErasedRecords.jsx";   // ERASE-3
import * as TrashLink from "../../client/src/components/settings/TrashLink.jsx";   // FLOWS-4
import * as DataSectionTop from "../../client/src/components/settings/DataSectionTop.jsx";   // FLOWS-4
import * as GiftCheckCard from "../../client/src/components/settings/GiftCheckCard.jsx";   // HONEST-16
import * as StatementList from "../../client/src/components/settings/StatementList.jsx";   // FIX-70
import * as StatementLedger from "../../client/src/components/settings/StatementLedger.jsx";   // HONEST-16
import * as StatementsOutOfDate from "../../client/src/components/settings/StatementsOutOfDate.jsx";   // FIX-202
import * as GivingLevelsCard from "../../client/src/components/settings/GivingLevelsCard.jsx";
import * as GivingPagesManager from "../../client/src/components/settings/GivingPagesManager.jsx";
import * as GivingSourcesManager from "../../client/src/components/settings/GivingSourcesManager.jsx";
import * as ImpactUpdatesManager from "../../client/src/components/settings/ImpactUpdatesManager.jsx";
import * as ImportsDrop from "../../client/src/components/settings/ImportsDrop.jsx";
import * as SourceFirstRead from "../../client/src/components/settings/SourceFirstRead.jsx";   // SQUARE-1
import * as InvitedList from "../../client/src/components/settings/InvitedList.jsx";   // WALKB-2
import * as BillingMore from "../../client/src/components/settings/BillingMore.jsx";   // HONEST-2
import * as ViewerExports from "../../client/src/components/settings/ViewerExports.jsx";   // ACCESS-1
import * as RoleTable from "../../client/src/components/settings/RoleTable.jsx";   // POLISH-14
import * as ImportsHistory from "../../client/src/components/settings/ImportsHistory.jsx";
import * as importsWords from "../../client/src/components/settings/importsWords.js";
import * as ImportReceiptExtras from "../../client/src/components/settings/ImportReceiptExtras.jsx";   // DATA-1
import * as InboundEmailCard from "../../client/src/components/settings/InboundEmailCard.jsx";
import * as MatchingEmployersCard from "../../client/src/components/settings/MatchingEmployersCard.jsx";
import * as PortalWebsiteSnippet from "../../client/src/components/settings/PortalWebsiteSnippet.jsx";
import * as ProcessingRatesCard from "../../client/src/components/settings/ProcessingRatesCard.jsx";
import * as SavedMappings from "../../client/src/components/settings/SavedMappings.jsx";
import * as settingsTabs from "../../client/src/components/settings/settingsTabs.js";
import * as SettingsShell from "../../client/src/components/settings/SettingsShell.jsx";   // SETTINGS-1
import * as SendingDomainCard from "../../client/src/components/settings/SendingDomainCard.jsx";
import * as YourVoiceCard from "../../client/src/components/settings/YourVoiceCard.jsx";
import * as OtherIncomeCard from "../../client/src/components/settings/OtherIncomeCard.jsx";
import * as StaffBoardList from "../../client/src/components/settings/StaffBoardList.jsx";
import * as MajorGiftsCheckbox from "../../client/src/components/settings/MajorGiftsCheckbox.jsx";   // WEALTH-1
import * as TeamAccess from "../../client/src/components/settings/TeamAccess.jsx";   // ACCESS-2
import * as OrgMenuEditor from "../../client/src/components/settings/OrgMenuEditor.jsx";   // NAV-1 (menu)
import * as WealthScoresTeamCard from "../../client/src/components/settings/WealthScoresTeamCard.jsx";   // WEALTH-1
import * as TaxReceiptsManager from "../../client/src/components/settings/TaxReceiptsManager.jsx";
import * as YearEndStatements from "../../client/src/components/settings/YearEndStatements.jsx";   // YEAREND-1
import * as TouchTypesCard from "../../client/src/components/settings/TouchTypesCard.jsx";   // TOUCH-1
import * as QuestionsEmail from "../../client/src/components/settings/QuestionsEmail.jsx";
import * as TimezoneCard from "../../client/src/components/settings/TimezoneCard.jsx";
import * as IssuedReceipts from "../../client/src/components/settings/IssuedReceipts.jsx";   // TRUTH-3

import * as WorkbookPeople from "../../client/src/components/import/WorkbookPeople.jsx";
import * as DateQuestions from "../../client/src/components/import/DateQuestions.jsx";
import * as fields from "../../client/src/components/import/fields.js";
import * as GiftHistoryImport from "../../client/src/components/import/GiftHistoryImport.jsx";
import * as ImportDetection from "../../client/src/components/import/ImportDetection.jsx";
import * as ImportDone from "../../client/src/components/import/ImportDone.jsx";
import * as ImportHeader from "../../client/src/components/import/ImportHeader.jsx";
import * as ImportMapping from "../../client/src/components/import/ImportMapping.jsx";
import * as ImportProgress from "../../client/src/components/import/ImportProgress.jsx";
import * as ImportPreview from "../../client/src/components/import/ImportPreview.jsx";   // ONBOARD-1
import * as ImportReader from "../../client/src/components/import/ImportReader.jsx";
import * as ImportReview from "../../client/src/components/import/ImportReview.jsx";
import * as MergeDuplicatesModal from "../../client/src/components/import/MergeDuplicatesModal.jsx";
import * as payload from "../../client/src/components/import/payload.js";
import * as reader from "../../client/src/components/import/reader.js";
import * as ThanksQuestion from "../../client/src/components/import/ThanksQuestion.jsx";
import * as SheetGuesses from "../../client/src/components/import/SheetGuesses.jsx";
import * as AuctionValues from "../../client/src/components/import/AuctionValues.jsx";   // ASKS-1
import * as TotalChecks from "../../client/src/components/import/TotalChecks.jsx";   // IMPORT-10
import * as RowChecks from "../../client/src/components/import/RowChecks.jsx";   // IMPORT-11
import * as PledgePays from "../../client/src/components/import/PledgePays.jsx";   // FIX-269
import * as FileWaiting from "../../client/src/components/import/FileWaiting.jsx";   // FIX-260
import * as EmailAndLate from "../../client/src/components/import/EmailAndLate.jsx";   // FIX-212
import * as SheetKinds from "../../client/src/components/import/SheetKinds.jsx";   // IMPORT-11
import * as MonthlyGivers from "../../client/src/components/import/MonthlyGivers.jsx";   // FIX-292
import * as EventPick from "../../client/src/components/import/EventPick.jsx";   // IMPORT-10
import * as ImportedBefore from "../../client/src/components/import/ImportedBefore.jsx";   // IMPORT-10
import * as SavedAnyway from "../../client/src/components/import/SavedAnyway.jsx";   // FIX-237
import * as FileChoices from "../../client/src/components/import/FileChoices.jsx";   // IMPORT-13
import * as RemindersToday from "../../client/src/components/import/RemindersToday.jsx";   // FIX-116
import * as NewFunds from "../../client/src/components/import/NewFunds.jsx";   // IMPORT-14
import * as VerificationSheets from "../../client/src/components/import/VerificationSheets.jsx";   // MIGRATE-1
import * as PeopleQuestions from "../../client/src/components/import/PeopleQuestions.jsx";   // IMPORT-14

import * as driftSection from "../../client/src/components/home/driftSection.jsx";
import * as goalSections from "../../client/src/components/home/goalSections.jsx";
import * as homeChips from "../../client/src/components/home/homeChips.jsx";
import * as HomeFirstLook from "../../client/src/components/home/HomeFirstLook.jsx";
import HomeHero from "../../client/src/components/home/HomeHero.jsx";   // COMMS-4 · HUB-1: the greeting on the wallpaper, Change photo for an admin
import * as railLater from "../../client/src/components/home/railLater.jsx";   // COMMS-4
import * as homeLower from "../../client/src/components/home/homeLower.jsx";
import BigJobs from "../../client/src/components/home/BigJobs.jsx";   // FIX-71
import TrashTwins from "../../client/src/components/home/TrashTwins.jsx";   // FIX-93
import * as WeekFive from "../../client/src/components/home/WeekFive.jsx";   // HOME-7
import * as HomePanel from "../../client/src/components/home/HomePanel.jsx";   // HOME-7
import PhotoStep from "../../client/src/components/home/PhotoStep.jsx";   // THREAD-4: the setup step's photo picker
import * as HomeCards from "../../client/src/components/home/HomeCards.jsx";   // HOME-7
import * as YearEndReadyCard from "../../client/src/components/home/YearEndReadyCard.jsx";   // YEAREND-1
import * as homeWeek from "../../client/src/components/home/homeWeek.jsx";   // HOME-7
import * as homeParts from "../../client/src/components/home/homeParts.jsx";
import * as moreSections from "../../client/src/components/home/moreSections.jsx";
import * as railViews from "../../client/src/components/home/railViews.jsx";
import * as retentionSections from "../../client/src/components/home/retentionSections.jsx";
import * as sectionStack from "../../client/src/components/home/sectionStack.jsx";
import * as threadRows from "../../client/src/components/home/threadRows.jsx";
import * as threadSection from "../../client/src/components/home/threadSection.jsx";
import * as threadCompact from "../../client/src/components/home/threadCompact.jsx";   // HOME-8
import * as HomeLater from "../../client/src/components/home/HomeLater.js";
import * as DriftList from "../../client/src/components/home/DriftList.jsx";
import { HomeMailLine } from "../../client/src/components/home/HomeMailLine.jsx";   // HONEST-16
import HandledMoves from "../../client/src/components/home/HandledMoves.jsx";   // NUMBERS-13 item 4
import YourPages from "../../client/src/components/publicPages/YourPages.jsx";   // DONOR-1
import BrandPhotos from "../../client/src/components/publicPages/BrandPhotos.jsx";   // DONOR-1
import * as ReadoutPanel from "../../client/src/components/home/ReadoutPanel.jsx";
import FinishedGifts from "../../client/src/components/home/FinishedGifts.jsx";   // FIX-108
import * as homeGrid from "../../client/src/components/home/homeGrid.js";
import * as PortfolioCard from "../../client/src/components/home/PortfolioCard.jsx";   // ACCESS-3
import * as Insights from "../../client/src/components/Insights.jsx";

const noop = () => {};
// What Dashboard hands a part of Home: the names given, then a no-op for every
// handler and an empty style for every style; anything else is not there.
const HANDLER = /^(set|on|load|open|close|go|submit|propose|move|toggle|save|enter|cancel|reset|do|start|handle|apply|ty[A-Z]|agentAsk|finishRow|threadClause|railBack|railRow|foldBtn)/;
const STYLE = /^(s[A-Z]\w*|cPad|inp|rowPad)$/;
function ctx(given = {}) {
  return new Proxy(given, { get: (t, k) => (k in t ? t[k] : typeof k !== "string" ? undefined : HANDLER.test(k) ? noop : STYLE.test(k) ? {} : undefined), has: () => true });
}
const wrap = { cardWrap: { background: "#FFFFFF" }, onPanel: true, surface: "home" };
const person = { id: "d_fake1", name: "Marisol Quentin", email: "marisol@example.org" };

// [name, () => element]. Each draws one part with fake data; `text` is what it must show.
export const CASES = [
  // ── Settings' cards ───────────────────────────────────────────────────
  ["settings/AppearancePage", () => <AppearancePage.default/>, /Light[\s\S]*Dark[\s\S]*Match my computer[\s\S]*Smaller[\s\S]*Larger/],
  ["settings/AddPhotos", () => <AddPhotos.AddPhotos isReadOnly={false}/>, /Add photos[\s\S]*headshots/],
  ["settings/AuditLog", () => <AuditLog.AuditRowDetail row={{ id: "a1", action: "update", entity: "donor", changes: { name: { from: "Marisol Q", to: "Marisol Quentin" } }, created_at: "2026-10-30T15:00:00Z", actor_name: "Allie Test" }}/>, /name:[\s\S]*Marisol Quentin/],
  ["settings/BccAddressCard", () => <BccAddressCard.BccAddressCard/>, /Logging email by BCC/],
  ["settings/BellNotices", () => <BellNotices.BellNotices/>, /In the bell[\s\S]*Nothing here sends an email/],
  ["settings/PhoneAlerts", () => <PhoneAlerts.PhoneAlerts onNavigate={noop} isReadOnly={false}/>, /On your phone[\s\S]*Alerts come to 1 phone[\s\S]*2 alerts in the last 30 days[\s\S]*Connect a calendar[\s\S]*iPhone, since Dec 27/],
  ["settings/BoardPackRecipientsCard", () => <BoardPackRecipientsCard.BoardPackRecipientsCard orgId="org_fake" isAdmin isReadOnly={false} onNavigate={noop}/>, /Who gets the board pack/],
  ["settings/OrgNameCard", () => <OrgNameCard.OrgNameCard org={{ id: "org_fake", name: "Larkspur Tide Alliance" }} isAdmin isReadOnly={false} onSaved={noop}/>, /Larkspur Tide Alliance[\s\S]*Edit name/],
  ["settings/CfTypeHelp", () => <CfTypeHelp.CfTypeHelp type="number" editing={false}/>, /Good for scores/],
  ["settings/BrandingManager", () => <BrandingManager.BrandingManager orgId="org_fake" isAdmin isReadOnly={false} onSaved={noop}/>, /Brand Identity/],
  ["settings/BringInAFile", () => <BringInAFile.BringInAFile onNavigate={noop} isReadOnly={false}/>, /Bring in a file/],
  ["settings/CoverFeesCard", () => <CoverFeesCard.CoverFeesCard orgId="org_fake" isAdmin/>, /Let Donors Cover Processing Costs/],
  ["settings/DpaDownload", () => <DpaDownload.DpaDownload/>, /Download the DPA/],
  ["settings/EmptyTrash", () => <EmptyTrash.EmptyTrash isAdmin isReadOnly={false}/>, /Empty trash/],
  ["settings/ExportManifest", () => <ExportManifest.ExportManifest manifest={{ files: [{ name: "gifts.csv", rows: 2 }, { name: "README.txt", rows: null }], leftOut: "1 person was left out because they were erased." }}/>, /gifts\.csv: 2 rows[\s\S]*README\.txt[\s\S]*1 person was left out/],
  ["settings/ErasedRecords", () => <ErasedRecords.ErasedRecords isAdmin/>, /Erased at a person.s request[\s\S]*1 person erased\.[\s\S]*ER-2026-0001[\s\S]*Download certificate[\s\S]*Copy as text/],
  ["settings/PrivacyAi", () => <PrivacyAi.PrivacyAiCard status={{ configured: true, enabled: true }} isAdmin name="Atlas" onNavigate={() => {}}/>, /Atlas and AI[\s\S]*Anthropic[\s\S]*OpenAI[\s\S]*Turn it off in Your Data/],
  ["settings/TrashList", () => <TrashList.TrashList isAdmin isReadOnly={false}/>, /Fiona Faketon[\s\S]*Import undo of fixture\.csv, 8 Nov[\s\S]*Restore/],
  ["settings/TrashLink", () => <TrashLink.TrashLink isAdmin lead="People you deleted are in the "/>, /People you deleted are in the Trash \(1\)/],
  ["settings/DataSectionTop", () => <DataSectionTop.DataSectionTop isAdmin/>, /restored from Trash \(1\)[\s\S]*Change of address/],
  ["settings/GiftCheckCard", () => <GiftCheckCard.GiftCheckCard isAdmin isReadOnly={false}/>, /^$/],   // nothing until its sentence has loaded
  ["settings/StatementList", () => <StatementList.StatementList run={{ id: "yer_1", year: 2026 }} list="all" testid="sl" find/>, /Fiona Faketon[\s\S]*\$250\.00[\s\S]*1 to 10 of 41/],
  ["settings/StatementsOutOfDate", () => <StatementsOutOfDate.StatementsOutOfDate onMake={noop} cant={false} busy={false} ready={{ year: 2026, built: 3, again: 1, left: 1, other: 0, hand: 0, outOfDateTotal: 2, outOfDate: [
    { receiptId: "r1", donorId: "d1", name: "Dov Castellan", why: ["It lists a $100.00 gift on March 10, 2026. On file, the $100.00 gift is dated June 1, 2026."], saysCents: 15000, nowCents: 15000, had: "emailed", hadOn: "January 4, 2027" },
    { receiptId: "r2", donorId: "d2", name: "Imre Falk", why: ["Nothing is left to state for 2026."], saysCents: 7500, nowCents: 0, had: null, hadOn: null }] }}/>,
  /2 statements are out of date[\s\S]*Already with the donor[\s\S]*Dov Castellan[\s\S]*Emailed January 4, 2027[\s\S]*Not sent yet, and held back[\s\S]*Imre Falk[\s\S]*now \$0\.00[\s\S]*Make the statements again[\s\S]*Makes the 1 again and withdraws the 1 with nothing left to state/],
  ["settings/StatementLedger", () => <StatementLedger.StatementLedger ledger={{ year: 2026, today: 3, standing: 2, ever: 2, sentence: "3 people or households get a 2026 statement as the gifts stand today.",
    lines: [{ key: "unmade", n: -1, sentence: "person or household has none yet.", rows: [] }], made: [{ key: "standing", n: 2, sentence: "standing today." }], runSentence: "2 made in all: 2 by 1 run.", files: [] }}/>, /accounted for[\s\S]*3 people or households[\s\S]*Issued and standing today/],
  ["settings/GivingLevelsCard", () => <GivingLevelsCard.GivingLevelsCard isAdmin isReadOnly={false}/>, /level/i],
  ["settings/GivingPagesManager", () => <GivingPagesManager.GivingPagesManager orgSlug="fake-org" isAdmin isReadOnly={false}/>, /Giving Pages[\s\S]*New Giving Page/],
  ["settings/GivingSourcesManager", () => <GivingSourcesManager.GivingSourcesManager isReadOnly={false} isAdmin onChanged={noop}/>, /Where giving comes in/],
  ["settings/ImpactUpdatesManager", () => <ImpactUpdatesManager.ImpactUpdatesManager isAdmin isReadOnly={false}/>, /Impact Updates/],
  ["settings/BillingMore", () => <><BillingMore.BillingInvoices isAdmin/><BillingMore.PlanTalkLink/></>, /Invoices[\s\S]*No invoices yet[\s\S]*Talk to Steward about changing plans/],   // HONEST-2
  ["settings/SourceFirstRead", () => <><SourceFirstRead.SameGiftList sourceId="gs1" version={0}/><SourceFirstRead.SourcePreview source={{ id: "gs1", displayName: "Square" }} onClose={noop} onImported={noop}/></>,
    /Same gift\? \(1\)[\s\S]*Harlan Quist[\s\S]*entered by hand[\s\S]*Square holds 2 payments since[\s\S]*1 looks like a gift already logged by hand, \$3,000[\s\S]*1 is new, \$50/],
  // CONNECT-5: the date is the gift's, not the day the file was brought in.
  ["settings/SourceFirstRead (a file)", () => <SourceFirstRead.SameGiftList door="file" version={0}/>, /Odile Marsh, \$37\.25 in a file you imported, dated Dec 4, 2026\./],
  // FIX-110: on the Zapier or API keys card, the question is its sentence, whose gift it is, and the two buttons.
  ["settings/SourceFirstRead (a tool)", () => <SourceFirstRead.SameGiftList door="api" onCard version={0}/>, /same \$150 gift Rosa Admin entered by hand, dated Dec 24\.[\s\S]*Sent for Willa Crane, dated Dec 24, 2026\.[\s\S]*Same gift[\s\S]*Two gifts/],
  ["settings/InvitedList", () => <InvitedList.InvitedList isAdmin/>, /Invited[\s\S]*wren\.halloway@example\.org[\s\S]*Revoke/],
  ["settings/ViewerExports", () => <ViewerExports.ViewerExports/>, /Viewers can export/],
  ["settings/RoleTable", () => <RoleTable.RoleTable isAdmin={false}/>, /What each role can do[\s\S]*Only if an admin turns on Viewers can export/],
  ["settings/ImportsDrop", () => <ImportsDrop.ImportsDrop isReadOnly={false}><div>Bring in a spreadsheet</div></ImportsDrop.ImportsDrop>, /Bring in a spreadsheet/],
  ["settings/ImportsHistory", () => <ImportsHistory.ImportsHistory/>, /Every file you have loaded, newest first/],
  ["settings/ImportReceiptExtras", () => <ImportReceiptExtras.ImportReceiptExtras importId="imp_x" undone/>, /Download the receipt \(PDF\)/],
  ["settings/importsWords", () => <div>{importsWords.fmtMoney(1234.5)} · {importsWords.fmtCount(1200)}</div>, /\$1,234\.50 · 1,200/],
  ["settings/InboundEmailCard", () => <InboundEmailCard.InboundEmailCard isReadOnly={false}/>, /Log an email by BCC[\s\S]*log-wrenfield@/],
  ["settings/MatchingEmployersCard", () => <MatchingEmployersCard.MatchingEmployersCard isAdmin isReadOnly={false}/>, /Employers Who Match Gifts/],
  ["settings/PortalWebsiteSnippet", () => <PortalWebsiteSnippet.PortalWebsiteSnippetCard ps={{ enabled: true, network_listed: true, org_slug: "wrenfield", display_name: "Wrenfield Commons Trust", portal_url: "https://www.stewardapp.dev/portal/wrenfield" }}/>, /See your giving with Wrenfield Commons Trust/],
  ["settings/ProcessingRatesCard", () => <ProcessingRatesCard.ProcessingRatesCard orgId="org_fake" isAdmin isReadOnly={false}/>, /How Donors Can Pay/],
  ["settings/QuestionsEmail", () => <QuestionsEmail.QuestionsEmail isAdmin isReadOnly={false}/>, /Questions email/],
  ["settings/SavedMappings", () => <SavedMappings.SavedMappings isReadOnly={false}/>, /Saved mappings[\s\S]*Gift Date/],
  ["settings/settingsTabs", () => <div>{settingsTabs.SETTINGS_TABS.map(t => t.label).join(", ")}</div>, /Your preferences, Organization, Your words/],
  ["settings/SettingsShell", () => { const groups = settingsTabs.groupsFor({ isAdmin: true, viewer: false, portalTier: false }), item = groups[1].items[0];
    return <SettingsShell.SettingsShell groups={groups} item={item} tab={null} phone={false} isAdmin values={{}} labelOf={t => t.label} hrefOf={id => "/app/settings?section=" + id} setSection={noop} toList={noop} onNavigate={noop} signer={null} orgName="Wrenfield" held="" refusal=""><p>A panel</p></SettingsShell.SettingsShell>; }, /Back to Home[\s\S]*Your preferences[\s\S]*A panel/],
  ["settings/SendingDomainCard", () => <SendingDomainCard.SendingDomainCard/>, /Send from your own address/],
  ["settings/YourVoiceCard", () => <YourVoiceCard.YourVoiceCard focused={false}/>, /Your voice, for the thank-yous Steward drafts/],
  ["settings/OtherIncomeCard", () => <OtherIncomeCard.OtherIncomeCard orgId="org_fake"/>, /Show other income on the board dashboard/],
  ["settings/StaffBoardList", () => <StaffBoardList.StaffBoardList onNavigate={noop}/>, /Staff and board/],
  ["settings/WealthScoresTeamCard", () => <WealthScoresTeamCard.WealthScoresTeamSetting isAdmin/>, /Everyone on the team can see Wealth Scores/],
  ["settings/MajorGiftsCheckbox", () => <MajorGiftsCheckbox.MajorGiftsCheckbox m={{ id: "u_fake", role: "member", can_major_gifts: false }} isAdmin setTeam={() => {}}/>, /Major gifts/],
  ["settings/OrgMenuEditor", () => <OrgMenuEditor.OrgMenuCard load={() => Promise.resolve({ layout: null, mgViews: ["top100"], hasP2p: false })} save={() => Promise.resolve({ layout: null, mgViews: ["top100"], hasP2p: false })}/>, /Menu/],
  ["settings/TeamAccess", () => <TeamAccess.SeesSelect m={{ id: "u_fake", name: "Fiona Faketon", role: "staff", sees: "assigned", can_export: false, can_wealth: false }} isAdmin setTeam={() => {}}/>, /Campaign cabinet/],
  ["settings/TaxReceiptsManager", () => <TaxReceiptsManager.TaxReceiptsManager orgId="org_fake" isAdmin isReadOnly={false}/>, /Tax Receipts/],
  ["settings/YearEndStatements", () => <YearEndStatements.default isReadOnly={false} onFill={noop}/>, /Year-End Giving Statements/],
  ["settings/TouchTypesCard", () => <TouchTypesCard.TouchTypesCard isAdmin isReadOnly={false}/>, /Kinds of touch[\s\S]*Add your own/],
  ["settings/IssuedReceipts", () => <IssuedReceipts.default isAdmin isReadOnly={false}/>, /Issued receipts/],
  ["settings/TimezoneCard", () => <TimezoneCard.TimezoneCard orgId="org_fake" isAdmin isReadOnly={false}/>, /time zone/i],

  // ── the import wizard's steps ─────────────────────────────────────────
  ["import/DateQuestions", () => <DateQuestions.MixedDatesQuestion dateConvEvidence={{ convention: "mixed", dayFirstEvidence: 12, monthFirstEvidence: 9, dayFirstExamples: ["25/03/2024"], monthFirstExamples: ["03/25/2024"], slashCells: 40 }} dateConventionChoice={null} setDateConventionChoice={noop}/>, /mixes conventions/],
  ["import/VerificationSheets", () => <VerificationSheets.VerificationSheets start isReadOnly={false}/>, /Move from DonorPerfect[\s\S]*Signed by Odessa Fennimore, Executive Director, on Dec 10, 2026[\s\S]*transactions\.csv/],
  ["import/fields", () => <div>{fields.plainFieldLabel("email")}</div>, /mail/i],
  ["import/GiftHistoryImport", () => <GiftHistoryImport.GiftHistoryImport donors={[person]} onClose={noop} onImported={noop}/>, /Import Giving History/],
  ["import/ImportDetection", () => <ImportDetection.ImportDetection parsed={{ headers: ["Name", "Amount", "Date"], rows: [["Marisol Quentin", "50", "2026-10-01"]] }} effectiveShape="transaction" shapeDetail={{ shape: "transaction", confidence: "high", reasons: [] }} parseReport={null} setShapeOverride={noop}/>, /We detected: individual gifts/],
  ["import/EmailAndLate", () => <div>
    <EmailAndLate.EmailGifts q={{ id: "emailGifts", text: "1 gift has an email and no name.", hint: "Nobody in Steward has the email.", rows: [{ email: "marisol@example.test", cents: 25000, day: "Oct 1, 2026", line: 2 }], more: 0, options: [{ key: "email", label: "Add them under the email" }, { key: "aside", label: "Leave them out" }] }} answers={{}} setAnswer={noop}/>
    <EmailAndLate.EmailRows r={{ sentence: "1 gift goes to the person with its email.", rows: [{ donorId: "d_fake", who: "Marisol Quentin", email: "marisol@example.test", cents: 5000, day: "Oct 2, 2026", line: 3 }], more: 2 }}/>
    <EmailAndLate.LateDays q={{ id: "lateDays", text: "1 gift is here on the wrong day.", hint: "Nothing is sent.", sentHead: "A receipt went out", rows: [{ giftId: "g_fake", donorId: "d_fake", who: "Marisol Quentin", cents: 10000, day: "Jan 1, 2027 here, Dec 31, 2026 in the file", papers: [{ kind: "receipt", number: "R-1", text: "Receipt R-1 says Jan 1, 2027." }] }], more: 0, foot: "Undo puts them back.", giftIds: ["g_fake"], options: [{ key: "fix", label: "Use the file's days" }] }} answers={{}} setAnswer={noop}/>
    <EmailAndLate.MovedDays m={{ sentence: "1 gift moved to the file's day.", rows: [{ giftId: "g_fake", donorId: "d_fake", who: "Marisol Quentin", cents: 10000, now: "Now on Dec 31, 2026", papers: [{ kind: "receipt", number: "R-1", text: "Receipt R-1 says Jan 1, 2027." }] }], more: 0 }}/>
  </div>, /marisol@example\.test[\s\S]*\$250\.00 on Oct 1, 2026, row 2[\s\S]*Leave them out[\s\S]*and 2 more[\s\S]*Receipt R-1 says[\s\S]*Use the file's days[\s\S]*Open the receipt to reissue it/],
  ["import/WorkbookPeople", () => <div>
    <WorkbookPeople.AddedPeople here={1} sub={{ people: { sheet: "People", added: [{ name: "Marisol Quentin", email: "marisol@example.test", sheet: "Gifts", line: 4, gifts: 1, cents: 25000, pledges: 0 }] } }}/>
    <WorkbookPeople.EmailMarks whose={{}} sub={{ people: { sheet: "People" }, emailMarks: [{ email: "odessa@example.test", line: 6, marks: ["doNotContact"], inFile: [], came: false }] }}/>
    <WorkbookPeople.SecondSheet of={{ sheet: "Board", text: "Steward reads one Donors sheet from a workbook, and it will read People." }}/>
  </div>, /1 person is on your Gifts sheet but not on your People sheet[\s\S]*with 1 gift, \$250\.00\. They are already in Steward\.\s+See the 1 person[\s\S]*row 6: odessa@example\.test, do not contact[\s\S]*it will read People/],
  ["import/ImportDone", () => <ImportDone.ImportDone result={{ batchErrors: [], created: 3, updated: 1, gifts: 4 }} hasBatchErrors={false} onClose={noop} onImported={noop} setResult={noop} setErr={noop} setFlaggedPage={noop} setUndoBusy={noop} flaggedPage={0} undoBusy={false}/>, /Import complete\.[\s\S]*3 donors added/],
  ["import/ImportPreview", () => <ImportPreview.StagedNotice staged={{ staged: true, sentence: "Staged: 3 people are in Steward but hidden from every count and list until the file is checked and made live.", verifyUrl: "/imports/imp_x/verify" }}/>, /Staged: 3 people[\s\S]*Check the file and make it live/],
  ["import/ImportHeader", () => <ImportHeader.ImportHeader onClose={noop}/>, /Import Donors/],
  ["import/ImportMapping", () => <ImportMapping.ImportMapping effectiveShape="transaction" TX_ROLES={[["date", "Gift date"], ["amount", "Amount"]]} txMap={{ date: "Date", amount: "Amount" }} parsed={{ headers: ["Date", "Amount"], rows: [["2026-10-01", "50"]] }} setTxMap={noop}/>, /Map gift columns/],
  ["import/ImportProgress", () => <ImportProgress.ImportReadout readout={{ headline: "312 people came in, 4 need a look.", lines: [] }}/>, /312 people came in/],
  ["import/ImportReader", () => <ImportReader.ImportReader parsed={null} xlsxSheets={null} workbook={null} bothMode={false} csvText="" setCsvText={noop} handleFile={noop} doParse={noop} err="" loading={false} moveAsked={true} setMoveAsked={noop}/>, /Choose your spreadsheet, or drag it here/],
  ["import/ImportReview", () => <ImportReview.ImportReview donorCount={3} giftCount={4} effectiveShape="transaction" err="" loading={false} cfUndecided={0} payload={{ donors: [], gifts: [] }} valueQuestions={[]} cfDecisions={{}} cfDefs={{}} valueAnswers={{}} stagePreview={{}} txMap={{}}/>, /3 donors ready · 4 gifts/],
  ["import/MergeDuplicatesModal", () => <MergeDuplicatesModal.MergeDuplicatesModal onClose={noop} onMerged={noop} isReadOnly={false}/>, /Merge Duplicates/],
  ["import/payload", () => <div>{payload.buildAutoMapping(["Email", "First Name"]).Email || "unmapped"}</div>, /^email$/],
  ["import/reader", () => <div>{typeof reader.parseFileToSheets}</div>, /function/],
  // ASKS-1: the auction value question, answered "Enter values", one item still to value
  ["import/AuctionValues", () => <AuctionValues.AuctionValues answers={{ auctionValue: "enter", itemValues: { "spa day": "200" } }} setAnswers={noop} disabled={false}
    u={{ gifts: [{ cents: 50000, auction: { item: "Spa Day", fmvCents: 20000 } }, { cents: 35000, auction: { item: "Signed Guitar", fmvCents: null } }],
         questions: [{ id: "auctionValue", kind: "auctionValue", text: "What were these items worth? Without a value, the receipts can't say what's deductible.", hint: "Steward does not guess the value.",
           options: [{ key: "enter", label: "Enter values" }, { key: "zero", label: "Treat as $0 value (fully deductible)" }], answer: "enter", missing: 1,
           items: [{ key: "spa day", item: "Spa Day", line: 2, who: "Wren Halloway" }, { key: "signed guitar", item: "Signed Guitar", line: 3, who: "Tobias Fenn" }] }] }}/>, /What were these items worth/],
  ["import/SheetGuesses", () => <><SheetGuesses.DateOrderQuestions questions={[{ id: "dateOrder:s|2", key: "s|2", sheet: "Gifts", header: "Date", text: "3/4/25: March 4 or 3 April?", hint: "1 date in Date could be read either way.", examples: [{ line: 2, raw: "3/4/25", month: "March 4, 2025", day: "3 April 2025" }], options: [{ key: "month", label: "Month first (March 4, 2025)" }, { key: "day", label: "Day first (3 April 2025)" }] }]} answers={{}} onAnswer={noop}/><SheetGuesses.GuessNotes u={{ dateGuesses: [], tidiedAmounts: { count: 1, rows: [{ sheet: "Gifts", line: 2, raw: "$75.5", shown: "$75.50" }] } }}/></>, /3\/4\/25: March 4 or 3 April\?[\s\S]*We tidied 1 amount/],
  // IMPORT-10: a total-looking row that does not foot, the event box, the same file twice
  ["import/TotalChecks", () => <TotalChecks.TotalChecks setAnswers={noop} disabled={false} answers={{}}
    u={{ totalChecks: [{ key: "Sheet1:48", sheet: "Sheet1", line: 48, label: "Total Wine & More", column: "Winning Bid Amount", statedCents: 7500, sumCents: 453000, cells: ["Total Wine & More", "75"] }] }}/>, /Not read, check these[\s\S]*Include/],
  ["import/EventPick", () => <><EventPick.EventSuggest typed="Night of The Stars" answers={{}} onPick={noop} disabled={false} u={{ orgEvents: [{ id: "evt_1", name: "NIght of the Stars 2026", date: "2026-10-03" }] }}/>
    <EventPick.EventMatchQuestion setAnswer={noop} disabled={false} q={{ id: "eventMatch", typed: "Night of The Stars", eventId: "evt_1", eventName: "NIght of the Stars 2026", eventDate: "2026-10-03", text: "Did you mean NIght of the Stars 2026?", hint: "Close to an event on your calendar." }}/></>, /NIght of the Stars 2026 · Oct 3, 2026[\s\S]*Did you mean NIght of the Stars 2026\?/],
  ["import/ImportedBefore", () => <ImportedBefore.ImportedBefore setAnswer={noop} onClose={noop} disabled={false}
    q={{ id: "importedBefore", importId: "imp_1", text: "You imported this file on Nov 12 (45 gifts). Import again anyway?" }}/>, /You imported this file on Nov 12 \(45 gifts\)[\s\S]*Import again anyway/],
  // IMPORT-13: one file's choices, each listing its rows
  ["import/FileChoices", () => <FileChoices.FileChoices setAnswer={noop} disabled={false} answers={{}}
    questions={[{ id: "unreadableDates", count: 1, default: "aside", text: "1 gift has a date Steward couldn't read: 'next Friday'", rows: [{ line: 37, who: "Bram Whitlock", cents: 50000, words: "next Friday" }],
      options: [{ key: "aside", label: "Set them aside" }, { key: "undated", label: "Import them undated" }] }]}/>, /1 gift has a date Steward couldn't read: 'next Friday'[\s\S]*Import them undated/],
  // IMPORT-14: funds the org doesn't have are asked; who is already here, in groups, every match shown
  // FIX-237: the answer after a lost connection, each way it can end. Only the import that is in has a Done button.
  ["import/SavedAnyway", () => <div>{["asking", "in", "undone", "not_in", "unknown"].map(state => <SavedAnyway.SavedAnyway key={state} state={state} what="workbook" onDone={noop}/>)}<SavedAnyway.SavedAnyway state="in" what="notes" onDone={noop}/></div>,
    /^\s*Steward lost the connection\. Checking what was saved…\s*Your workbook is in\s*The connection was lost after everything was saved, so don't import it again\.[^]*Settings, Imports\.\s*Done\s*This import was undone\. Open the file again to bring it in\.\s*Not imported\s*The connection was lost before your workbook was saved\. Nothing was written\. Try again\.\s*Steward still can't be reached\.[^]*look in Settings, Imports\.\s*Your notes are in[^]*Done\s*$/],
  ["import/NewFunds", () => <NewFunds.NewFunds setAnswers={noop} disabled={false} answers={{}}
    q={{ kind: "newFunds", text: "2 funds aren't in Steward yet: Fund That Does Not Exist 2099, Buidling Fund.", hint: "Nothing is created until you say so.",
      funds: [{ key: "fund that does not exist 2099", name: "Fund That Does Not Exist 2099", sentence: "1 gift, $300.00" }, { key: "buidling fund", name: "Buidling Fund", sentence: "1 gift, $125.00", suggest: { id: "f_b", name: "Building Fund" } }],
      orgFunds: [{ id: "f_b", name: "Building Fund" }] }}/>, /2 funds aren't in Steward yet[\s\S]*Buidling Fund/],
  ["import/PeopleQuestions", () => <><PeopleQuestions.PeopleQuestions setAnswers={noop} disabled={false} answers={{}}
    u={{ questionGroups: [{ group: "sameName", text: "More than one person in Steward has this name", count: 1, suggested: 0 }],
      questions: [{ id: "person:k|Ana Ruiz", kind: "person", key: "k|Ana Ruiz", group: "sameName", text: "Your records have more than one Ana Ruiz. Which one is on row 4?", options: [{ key: "d1", label: "Ana Ruiz" }, { key: "new", label: "Someone new" }] }] }}/>
    <PeopleQuestions.MatchedList u={{ matchedList: { count: 1, byReason: { "same email": 1 }, rows: [{ name: "Bo Lind", line: "Sheet1:2", to: "Bo Lind", why: "same email" }] } }}/></>,
    /Treat every remaining one as someone new[\s\S]*1 person already in Steward \(1 by same email\)/],
  // FIX-292: what people give each month, under the sheet's name and on the receipt
  ["import/MonthlyGivers", () => <><MonthlyGivers.MonthlySheetNote sheet="Recurring" u={{ monthlyGivers: { sheets: [{ sheet: "Recurring", rows: 2, cents: 5000, chosen: true }] } }}/><MonthlyGivers.NotMarked testid="n" rows={[{ sentence: "Row 5: Bo Lind, $40, \"Quarterly\", not monthly." }]}/>
    <MonthlyGivers.MonthlyReceipt m={{ lines: ["1 monthly giver, $25 a month"], others: [{ sentence: "Row 6: Cy Orr, $10, status \"Cancelled\"." }] }}/></>, /adds no gifts from this sheet[\s\S]*Row 5: Bo Lind[\s\S]*1 monthly giver, \$25 a month[\s\S]*Row 6: Cy Orr/],
  // IMPORT-11: what each sheet is; the cap, copies and future-dated rows
  ["import/SheetKinds", () => <SheetKinds.SheetKinds setAnswers={noop} disabled={false} answers={{}}
    u={{ joinSentence: "60 people and 136 gifts ($8,005.00) joined on Constituent ID.", tables: [{ sheet: "Donors", kind: "people" }, { sheet: "Gifts", kind: "gifts" }],
      sheetsSetAside: [{ sheet: "Read Me", reason: "no table of names or amounts on it", sentence: "Sheet 'Read Me' is set aside: no table of names or amounts on it." }] }}/>,
    /What each sheet is[\s\S]*joined on Constituent ID[\s\S]*Sheet 'Read Me' is set aside/],
  ["import/RowChecks", () => <><RowChecks.RowChecksPreview setAnswers={noop} disabled={false} answers={{}}
    u={{ aside: [], rowChecks: { overCap: { count: 1, rows: [{ sheet: "Sheet1", line: 22 }], sentence: "row 22: over $100,000,000, the most one gift can be in Steward. Set aside." },
      copies: { count: 1, imported: false, rows: [{ sheet: "Sheet1", line: 23, copyOf: 2 }], sentence: "1 row is an exact copy of another row: row 23 (copy of row 2)." },
      future: { count: 1, from: "2031-01-01", to: "2031-01-01", rows: [{ sheet: "Sheet1", line: 33, who: "Fran Laterday", date: "2031-01-01", cents: 123456 }] } } }}/>
    <RowChecks.RowChecksCounted rc={{ copies: { count: 1, imported: false } }}/></>,
    /over \$100,000,000, the most one gift can be in Steward[\s\S]*Skip the copies[\s\S]*dated Jan 1, 2031[\s\S]*exact copy of another row: skipped/],
  ["import/RemindersToday", () => <RemindersToday.RemindersToday list={RemindersToday.addReminders([{ key: "f:7", label: "Pledge visit", daysBefore: 7, n: 9 }], [{ key: "f:7", label: "Pledge visit", daysBefore: 7, n: 3 }])}/>, /12 people have a pledge visit in the next 7 days, so their reminders start today\./],
  ["import/PledgePays", () => <><PledgePays.PledgePays onCount={noop} p={{ pays: { count: 1, pledges: 1, on: true, sentence: "1 gift ($100) pays an open pledge.", rows: [] },
      near: { count: 2, pledges: 2, on: false, sentence: "2 gifts were given before the pledge.", rows: [] } }}/>
    <PledgePays.PledgesPaid sentence="1 gift paid an open pledge." rows={[{ sentence: "Cora Lane, $100" }]}/></>,
    /pays an open pledge\.[\s\S]*Count it toward the pledge[\s\S]*Count them toward the pledges[\s\S]*1 gift paid an open pledge\. See it/],
  ["import/FileWaiting", () => <FileWaiting.FileWaiting waiting={{ count: 1, cents: 5000 }} go={noop}/>, /1 gift \(\$50\) isn't in Steward yet[\s\S]*Nothing is added until/],
  ["import/ThanksQuestion", () => <ThanksQuestion.ThanksQuestion preview={{ ask: true, thankYous: 4, defaultAnswer: "yes", defaultSentence: "We will draft 4 thank-yous." }} answer={null} onChange={noop}/>, /already been thanked\?[\s\S]*We will draft 4 thank-yous/],

  // ── Home's parts ───────────────────────────────────────────────────────
  ["home/HomeFirstLook", () => HomeFirstLook.homeHead(ctx({ surface: "board", todayStr: "Nov 2, 2026", editMode: false, layout: [] })), /As of Nov 2, 2026\. Numbers a board can read\.\s*Edit/],
  // COMMS-4: the greeting, the day and the org are Home's hero; someone who sees only their own people has an Edit in it.
  ["home/HomeHero", () => <><HomeHero greeting="Good morning" firstName="Allie" day="Monday, November 2" orgName="Wrenfield Commons Trust" layoutReady isAdmin/><HomeHero scoped layoutReady greeting="Good evening" firstName="Sam" day="Tuesday, November 10" enterEdit={noop}/></>, /Good morning, Allie[\s\S]*Monday, November 2[\s\S]*Wrenfield Commons Trust[\s\S]*Print this week's notes[\s\S]*Change photo[\s\S]*Good evening, Sam[\s\S]*Tuesday, November 10[\s\S]*Edit/],
  ["home/railLater", () => <div>{typeof railLater.railView === "function" ? "opens on a click" : "missing"}{railLater.railView({ L: { title: "Follow-ups", rows: [], empty: "Nothing planned." }, setRailView: noop })}</div>, /opens on a click/],
  ["home/homeParts", () => <homeParts.OneLineEmpty line="No donors drifting." detail="Checked every donor with two or more gifts."/>, /No donors drifting/],
  ["home/homeChips", () => { const GoalStat = homeChips.GoalStat(); return <GoalStat label="This FY" value="$12,400"/>; }, /This FY[\s\S]*\$12,400/],
  ["home/goalSections", () => goalSections.scopeToggle(ctx({ scope: "mine", homeData: { multiOfficer: true } })), /Showing:[\s\S]*My donors[\s\S]*Whole org/],
  ["home/retentionSections", () => retentionSections.retentionPipelineSection(ctx({ ...wrap, countsByStage: { prospect: 3, active: 12, lapsed: 4 }, driftData: null, recurringHealth: null })), /Pipeline[\s\S]*Prospect/],
  ["home/driftSection", () => { const e = driftSection.driftEmptyState(ctx({ driftData: { counts: { driftingHigh: 0, lapsed: 3 }, evaluated: 40, giftedDonorCount: 40, onPattern: 37, excluded: 0 }, driftRows: [], driftHighRows: [] })); return <div>{e.head}{e.body}</div>; }, /No donors drifting[\s\S]*Checked 40 donors/],
  ["home/threadRows", () => <ul>{threadRows.threadReadoutRow(ctx({ ro: { id: "r1", title: "Your file brought in 312 people.", forDate: "2026-11-01", lines: [] } }))}</ul>, /312 people/],
  ["home/threadCompact", () => <ul>{threadCompact.threadRowCompact(ctx({ t: { id: "th1", donorId: "d1", donorName: "Mabel Orrin", overdue: true, overdueDays: 2, nextStep: { label: "Send the spring photos", due: "2026-11-20" } }, finishRow: noop, onNavigate: noop, openRailDonor: noop, isReadOnly: false }))}</ul>, /2 days late[\s\S]*Mabel Orrin[\s\S]*Send the spring photos[\s\S]*Done/],
  ["home/threadSection", () => threadSection.homeCrossoverCard(ctx({ surface: "home", crossover: { nextStep: { label: "Ask 6 volunteers for a first gift", why: "They already give their time." } }, onNavigate: noop })), /Ask 6 volunteers/],
  ["home/moreSections", () => moreSections.sequencesSection(ctx({ ...wrap, seqLines: [{ id: "s1", line: "Welcome series: 3 people this week" }] })), /Sequences/],
  ["home/railViews", () => railViews.railListView(ctx({ L: { title: "Follow-ups", rows: [], empty: "Nothing planned." }, railBack: () => null, railRow: () => null })), /Follow-ups[\s\S]*Nothing planned/],
  ["home/sectionStack", () => { const s = sectionStack.sectionStack(ctx({ ...wrap, layout: [{ id: "thread", visible: true }], editMode: false, threadSection: <div>The thread</div>, t: x => x })); return <div>{s && s.top}{s && s.lower}</div>; }, /The thread/],
  ["home/homeLower", () => homeLower.homeLower(ctx({ surface: "home", editMode: false, wordsOffer: true, sectionStack: null, homeCrossoverCard: null })), /What do you call them/],
  // HOME-6 hotfix: Home's moves deck while the org's Insights are still being built (deck.tabs is empty) says so, never the error screen.
  ["Insights/HomeMoves preparing", () => <Insights.HomeMoves onNavigate={noop} isReadOnly={false}/>, /Your moves[\s\S]*Insights are being prepared/],
  // HOME-6: the drifting list, the readout panel and Home's grid.
  ["home/DriftList", () => <DriftList.DriftList drift={{ count: 6, people: [{ id: "d1", name: "Odessa Penwright", short: "Gave Dec 2025, nothing since", reason: "Past their usual time.", stakeCents: 50000, lastCents: 25000, lastDate: "2025-12-03" }] }} onNavigate={noop}/>, /Drifting · 6[\s\S]*Odessa Penwright[\s\S]*\$500[\s\S]*Last \$250[\s\S]*Show all 6/],
  ["home/ReadoutPanel", () => <ReadoutPanel.ReadoutPanel id="ro1" title="What your history shows" onClose={noop}/>, /What your history shows/],
  ["home/homeGrid", () => <div>{/grid-template-columns: minmax\(0, 7fr\) minmax\(300px, 3fr\)/.test(homeGrid.HOME_GRID_CSS) ? "seven to three" : "no grid"}</div>, /seven to three/],
  // ACCESS-3: what someone who sees only their own people is asked first; their greeting is home/HomeHero.
  ["home/PortfolioCard", () => <div>head:<PortfolioCard.ScopedHomeHead editMode={false} loadThreads={noop} threadScope="mine"/></div>, /head:[\s\S]*\S/],
  ["home/HomeLater", () => <div>{["threadSection", "driftSection", "sectionStack", "homeOverlays", "cardsBlock"].filter(k => typeof HomeLater[k] === "function").join(" ")}</div>, /threadSection driftSection sectionStack homeOverlays cardsBlock/],
  // HOME-7: this week's five (while it reads), the panel, the cards and Home's work column.
  ["home/BigJobs", () => <BigJobs onNavigate={noop} first={[{ id: "undo:i1", importId: "i1", kind: "undo", status: "running", percent: 40, title: "Undoing “old donors.csv”", sentence: "12,000 records to take back, 40% done." }]}/>, /Undoing “old donors.csv”[\s\S]*40% done/],   // FIX-71
  ["home/TrashTwins", () => <TrashTwins isAdmin isReadOnly={false} onHold={noop} rows={[{ donorId: "d1", name: "Odessa Penwright", trashedId: "d9", sentence: "Someone with this email is in Trash. Bring them back and merge?" }]}/>, /Odessa Penwright gave online\. Someone with this email is in Trash\. Bring them back and merge\?[\s\S]*Bring them back and merge[\s\S]*Leave them in Trash/],
  ["home/WeekFive", () => <WeekFive.WeekFive onNavigate={noop} isReadOnly={false}/>, /Reading your donors|could not be read/],
  ["home/HomeMailLine", () => <HomeMailLine onNavigate={noop}/>, /^$/],   // nothing until the mail status has loaded
  ["home/HandledMoves", () => <HandledMoves onNavigate={noop} isReadOnly={false} initial={{ rows: [{ kind: "five", id: "wf1", donorId: "d1", name: "Odessa Penwright", state: "done", words: "Marked done", reopen: "/home/five/wf1/reopen" }], sentence: "1 move you marked done or set aside since Monday. Reopen puts one back." }}/>, /Odessa Penwright[\s\S]*Marked done[\s\S]*Reopen/],
  // THREAD-4: the network is cut, so the landscape list reads empty; the title, Use your own photo and Skip still draw.
  ["home/PhotoStep", () => <PhotoStep onClose={noop}/>, /Pick a photo for your Home[\s\S]*It fills the top of Home[\s\S]*Use your own photo[\s\S]*Skip, use a landscape/],
  ["home/HomePanel", () => <HomePanel.HomePanel userId="u1" today="2026-11-27" threads={[{ id: "t1", donorId: "d1", donorName: "Odessa Penwright", overdue: true, overdueDays: 2, nextStep: { label: "Send the photos", due: "2026-11-25" } }]} threadOpen={9} finishRow={noop} onSeeThread={noop} cards={null} drift={null} openProfile={noop}/>, /The Thread · 9[\s\S]*2 days late[\s\S]*Odessa Penwright[\s\S]*See all 9 in the Thread/],
  ["home/YearEndReadyCard", () => <YearEndReadyCard.default onNavigate={noop} style={{}} eyebrow={{}}/>, /Year-end statements[\s\S]*41 donors get a 2026 statement[\s\S]*Fill in the EIN/],
  ["home/HomeCards", () => <HomeCards.MajorPlanned cards={null} planned={{ count: 4, bequests: 0, definition: "A sign is something in their own record.", top: [{ donorId: "d2", name: "Harlan Quist", sign: "Stock" }] }} onNavigate={noop} openProfile={noop} onSeePlanned={noop}/>, /Planned giving[\s\S]*See all 4[\s\S]*Harlan Quist/],
  // DONOR-1: Public pages: a giving row with its figure, its decision and its thank-you link; the brand screen with a colour some looks adjust.
  ["publicPages/YourPages", () => <YourPages data={{ tabs: [{ key: "giving", label: "Giving", count: 1, rows: [{ id: "gp1", kind: "giving", title: "Spring supper", status: "live", statusWords: "Live", look: "evening", lookLabel: "Evening", thumb: null, edit: "/portal-editor?page=gp1", preview: "/give/zz/spring", link: "https://example.test/give/zz/spring", figure: { label: "raised", value: 1200, measure: "money", source: { key: "page-raised", params: { gpage: "gp1" } } }, note: "", thankYou: { on: true, templateId: "et1", starterKey: "thank_you", label: "Thank-you email: on" } }], sentence: { text: "Spring supper is doing the most: $1,200 raised so far.", parts: [{ text: "Spring supper is doing the most: " }, { figure: { label: "raised", value: 1200, measure: "money", source: { key: "page-raised", params: { gpage: "gp1" } } } }, { text: " raised so far." }] } }] }} brand={{ colours: {} }} orgName="Zzwren Valley Arts Trust" isReadOnly={false} onNavigate={noop} onStartNew={noop}/>, /Spring supper is doing the most[\s\S]*LIVE[\s\S]*Evening look[\s\S]*Copy link[\s\S]*Thank-you email: on/],
  ["publicPages/BrandPhotos", () => <BrandPhotos data={{ logo: null, logoLight: null, colours: { ground: "", accent: "#FFFF00", button: "", paper: "" }, signer: { name: "", title: "" }, replyTo: "", tax: { ready: false, line: null, missingSentence: "Your pages print no tax line or EIN until Settings, Tax receipts has an EIN." }, fullGiftLine: "", photos: [], photoCount: 0 }} setData={noop} reload={noop} orgName="Zzwren Valley Arts Trust" isAdmin isReadOnly={false} onNavigate={noop}/>, /Zzwren Valley Arts Trust[\s\S]*Accent #FFFF00 is hard to read[\s\S]*Photos · 0[\s\S]*Until you add your own, Steward uses real photos[\s\S]*print no tax line/i],
  // FIX-108: the headline, its line, the "?", one row with its reason and its step, and the foot's three parts.
  ["home/FinishedGifts", () => <FinishedGifts role="staff" isReadOnly={false} toConfirm={5} onNavigate={noop} openProfile={noop} finished={{ total: 8, finished: 2, toFinish: 6, older: 3, definition: "Every gift dated in the last 30 days.",
    headline: [{ name: "finished", value: 2, label: "Gifts finished", source: { key: "finished-gifts", params: { part: "finished" } } }, { text: " of " }, { name: "total", value: 8, label: "Gifts, finished or not", source: { key: "finished-gifts", params: { part: "all" } } }, { text: " gifts are finished" }],
    line: [{ text: "From the last 30 days." }], toFinishSource: { key: "finished-gifts", params: { part: "to-finish" } }, olderSource: { key: "unthanked", params: {} },
    rows: [{ id: "g1", donorId: "d1", name: "Odessa Penwright", amount: 500, reason: "Thanked today. No receipt yet, and it is $250 or more.", step: { kind: "receipt", label: "Make the receipt" } }] }}/>, /2 of 8 gifts are finished[\s\S]*From the last 30 days\.[\s\S]*Odessa Penwright[\s\S]*No receipt yet[\s\S]*\$500[\s\S]*Make the receipt[\s\S]*See all 6[\s\S]*3 older gifts still need a thank-you[\s\S]*5 more to confirm/],
  ["home/homeWeek", () => homeWeek.homeWork(ctx({ auth: { user: { id: "u1" } }, today: "2026-11-27", threadList: [], threadStat: { open: 0 }, threadsData: {}, finishRow: noop, setRailView: noop, railReads: { cards: null }, weekData: null, thankYouSection: null, onNavigate: noop, openProfile: noop, isReadOnly: false })), /The Thread · 0[\s\S]*Nothing is waiting on you/],
  // DONOR-1: each of the four looks draws the org's wordmark, its headline, the true lines only, and the give button's total to the cent.
  // HOTFIX-FEE: the fee box starts unchecked (the plain $50) unless the org set it to start checked ($51.44).
  ...["evening", "morning", "editorial", "bold"].flatMap(k => [false, true].map(start => [`looks/LookPage ${k}${start ? ", fee box starting checked" : ""}`, () => <LookPage org={{ name: "Wrenfield Commons Trust" }}
    givingPage={{ id: "gp1", title: "Every child gets a warm coat this winter", story: "Forty families asked for help last year.", fundName: "Coat Fund" }}
    look={{ key: k, tokens: resolveLookTokens(k, {}).tokens, words: { portraitTitle: "Maya, age 9" }, hero: null, photos: [], contactEmail: "",
      mark: { name: "Wrenfield Commons Trust", logo: null, town: "Salem, MA" },
      truth: pageTruth({ coverFeesEnabled: true, ...(start ? { coverFeesStartChecked: true } : {}), feeRate: { pct: 0.022, flatCents: 30, capCents: null }, raised: 4200, goal: 10000, donorCount: 38 }) }}
    spec={{ amount: { amountsCents: [2500, 5000, 10000], frequencies: ["once", "monthly"], allowOther: true } }}
    impacts={[[5000, "One warm coat"]]} impactFor={() => ""} headline="Every child gets a warm coat this winter" lede="Forty families asked for help last year."
    submitting={false} submitErr="" onSubmit={noop} preview={null}/>,
    start ? /Wrenfield Commons Trust[\s\S]*Give to Coat Fund[\s\S]*38 neighbors have given so far[\s\S]*Add \$1\.44 so the card fee[\s\S]*Give \$51\.44[\s\S]*One warm coat/i
      : /Wrenfield Commons Trust[\s\S]*Give to Coat Fund[\s\S]*38 neighbors have given so far[\s\S]*Add \$1\.44 so the card fee[\s\S]*Give \$50(?![.\d])[\s\S]*One warm coat/i])),
];

class Boundary extends React.Component {
  constructor(p) { super(p); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() { return this.state.error ? <div data-render-error>RENDER ERROR: {String(this.state.error && this.state.error.message)}</div> : this.props.children; }
}
function Draw({ make }) { return make(); }

window.__names = CASES.map(c => c[0]);
window.__case = async name => {
  const c = CASES.find(x => x[0] === name);
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  root.render(<MemoryRouter><Boundary><Draw make={c[1]}/></Boundary></MemoryRouter>);
  // The 250 ms lets a part that breaks after its first draw break. A part that draws nothing until a read answers
  // (DpaDownload) can need longer on a busy runner (#776, shard 4, 16 Dec), so wait for its text, not for a clock.
  await new Promise(r => setTimeout(r, 250));
  const broke = () => el.querySelector("[data-render-error]"), until = Date.now() + 10000;
  while (!broke() && !c[2].test(document.body.innerText) && Date.now() < until) await new Promise(r => setTimeout(r, 50));
  const text = document.body.innerText;   // a modal draws into the body, beside el
  const error = el.querySelector("[data-render-error]") ? text : null;
  root.unmount(); el.remove();
  return { text, error, pattern: c[2].source, flags: c[2].flags };
};
