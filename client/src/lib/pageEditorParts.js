// client/src/lib/pageEditorParts.js · DONOR-2. EACH PRODUCT'S PARTS FOR THE ONE PAGE EDITOR.
//
// The page editor (client/src/pages/PortalEditor.jsx) edits every public page:
// giving pages are Money's, volunteer and membership pages are Programs'. Like
// tabRegistry.js for the tabs, this file only hands each product's editor parts
// to the editor, so the editor names no other product's module
// (docs/architecture/products.json "wiring").
export { default as ShiftsPane } from "../pages/volunteerEditor/ShiftsPane";
export { default as DoorQr } from "../pages/volunteerEditor/DoorQr";
export { VolunteerTabs, HoursPreview } from "../pages/volunteerEditor/VolunteerEditorParts";
export { default as VolunteerLook } from "../pages/looks/VolunteerLook";
export { default as MembershipLook } from "../pages/looks/MembershipLook";
