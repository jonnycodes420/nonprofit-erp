// client/src/lib/cancelMeeting.js · FORMS-1 item 4. CANCEL A MEETING FROM THE CALENDAR, WITH UNDO.
//
// Fleet (10 Dec): "The Calendar page offers no delete for a meeting (cancel lives only on the donor
// profile)." The Calendar's meeting card calls this, loaded on press. It asks first in the profile's own
// words, cancels through the profile's route (POST /calendar/events/:id/cancel), and offers Undo when the
// meeting was kept in Steward: Undo is the trash's own restore (server/tasks/meetingCancel.js), which puts
// the meeting back and lays its prep, follow-up and next step out again. A meeting on Google or Outlook is
// deleted there and its guests are told, so the toast says so instead of offering Undo.
import { apiFetch } from "../api";
import { askConfirm } from "../components/ConfirmDialog";
import { offerUndo } from "../components/EditHistory";

// Resolves { done: true } once cancelled, { done: false } when she kept it; throws the route's refusal.
export async function cancelMeeting(item, onChanged) {
  const eventId = item.ref.calendarEventId;
  const synced = !!item.ref.synced;
  const ok = await askConfirm({
    title: "Cancel this meeting?",
    body: synced
      ? "It comes off your connected calendar and its guests are told. The prep and follow-up close, and the next step goes back to what it was."
      : "It comes off your calendar, the prep and follow-up close, and the next step goes back to what it was. You can undo it.",
    yes: "Cancel the meeting", no: "Keep it", danger: true,
  });
  if (ok !== true) return { done: false };
  const r = await apiFetch(`/calendar/events/${encodeURIComponent(eventId)}/cancel`, { method: "POST", body: "{}" });
  if (r && r.undoId) {
    offerUndo({ message: r.sentence || "Cancelled.", undoAction: async () => {
      const u = await apiFetch(`/deleted-records/${encodeURIComponent(r.undoId)}/restore`, { method: "POST" });
      if (onChanged) onChanged("");
      return u;
    } }, item.title);
  }
  if (onChanged) onChanged((r && r.sentence) || "Cancelled.");
  return { done: true };
}
