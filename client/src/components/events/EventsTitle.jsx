// events/EventsTitle.jsx · HUB-1 (was COMMS-4's EventsHero). How Events opens: its title on cream, and the
// next event by name and day. No photo: only Home has one.
import { RecordLink } from "../RecordLink";
import { tabHref } from "../../lib/appUrls";
import { T } from "../shared";
import HubTitle from "../HubTitle";
import { eventTab } from "../../../../shared/eventStatus.js";
import { displayDate } from "../../../../shared/displayDate.js";

export default function EventsTitle({ events, today, onOpen }) {
  const next = (events || []).filter(e => e.date && eventTab(e, today) === "upcoming").sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
  return <HubTitle title="Your events." line={next ? <>Next is <RecordLink to={tabHref("events", { eventId: next.id })} onOpen={() => onOpen(next)} data-record-link="event" style={{ color: T.greenText, fontWeight: 700, textDecoration: "none" }}>{next.name}</RecordLink>, {displayDate(next.date)}.</> : "Galas, tickets, sponsors and who came."} />;
}
