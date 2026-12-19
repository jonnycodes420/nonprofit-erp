// client/src/lib/pageEditorParts.js · DONOR-2. EACH PRODUCT'S PARTS FOR THE ONE PAGE EDITOR.
//
// The page editor (client/src/pages/PortalEditor.jsx) edits every public page:
// giving pages are Money's, volunteer and membership pages are Programs'. Like
// tabRegistry.js for the tabs, this file only hands each product's editor parts
// to the editor, so the editor names no other product's module
// (docs/architecture/products.json "wiring").
// FIX-68 item 5: each loads only when a page of its kind draws it, so the giving page editor downloads none.
import { later } from "./lazyRetry";

export const ShiftsPane = later(() => import("../pages/volunteerEditor/ShiftsPane"));
export const DoorQr = later(() => import("../pages/volunteerEditor/DoorQr"));
export const VolunteerTabs = later(() => import("../pages/volunteerEditor/VolunteerEditorParts"), "VolunteerTabs");
export const HoursPreview = later(() => import("../pages/volunteerEditor/VolunteerEditorParts"), "HoursPreview");
export const VolunteerLook = later(() => import("../pages/looks/VolunteerLook"));
export const MembershipLook = later(() => import("../pages/looks/MembershipLook"));
