// events/EventsHero.jsx · COMMS-4. How Events opens: the shared hero, and the next event by name and day.
import PhotoHero from "../PhotoHero";
import { RecordLink } from "../RecordLink";
import { tabHref } from "../../lib/appUrls";
import { T } from "../shared";
import { eventTab } from "../../../../shared/eventStatus.js";
import { displayDate } from "../../../../shared/displayDate.js";

export default function EventsHero({ events, today, onOpen }) {
  const next = (events || []).filter(e => e.date && eventTab(e, today) === "upcoming").sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
  return <PhotoHero title="Your events." line={next ? <>Next is <RecordLink to={tabHref("events", { eventId: next.id })} onOpen={() => onOpen(next)} data-record-link="event" style={{ color: T.inkInverse, fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 3 }}>{next.name}</RecordLink>, {displayDate(next.date)}.</> : "Galas, tickets, sponsors and who came."} />;
}
