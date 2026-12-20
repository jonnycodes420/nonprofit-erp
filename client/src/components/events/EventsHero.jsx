// events/EventsHero.jsx · COMMS-4. How Events opens: the shared hero, and the next event by name and day.
import PhotoHero from "../PhotoHero";
import { eventTab } from "../../../../shared/eventStatus.js";
import { displayDate } from "../../../../shared/displayDate.js";

export default function EventsHero({ events, today }) {
  const next = (events || []).filter(e => e.date && eventTab(e, today) === "upcoming").sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
  return <PhotoHero title="Your events." line={next ? `Next is ${next.name}, ${displayDate(next.date)}.` : "Galas, tickets, sponsors and who came."} />;
}
