// home/HomeHero.jsx · COMMS-4. How Home opens: the shared hero, the greeting as its title, and the day and
// the org under it. What sat at the right of the old greeting row (Print this week's notes; Edit, for
// somebody whose Home still has sections to arrange) sits in the same place in the photo.
import PhotoHero from "../PhotoHero";
import { T } from "../shared";

const act = { background: "transparent", border: "none", padding: 0, color: T.inkInverse, fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", textDecoration: "underline", textUnderlineOffset: 3 };

export default function HomeHero({ greeting, firstName, day, orgName, scoped, editMode, enterEdit, cancelEdit, saveEdit, resetLayout, layoutReady, wait }) {
  const actions = !scoped ? <a href="/print/notes?print=1" target="_blank" rel="noopener" data-testid="home-print-notes" style={act}>Print this week's notes</a>
    : editMode ? <>
        <button type="button" onClick={resetLayout} style={act}>Reset to default</button>
        <button type="button" onClick={cancelEdit} style={act}>Cancel</button>
        <button type="button" onClick={saveEdit} style={act}>Done</button>
      </> : <button type="button" onClick={enterEdit} disabled={!layoutReady} title={layoutReady ? undefined : "Waiting for your layout to load"} aria-label="Edit Home layout, reorder or hide sections" style={{ ...act, visibility: layoutReady ? undefined : "hidden" }}>Edit</button>;
  return <PhotoHero tall gutter={24} inner={1152} testid="home-greeting" wait={wait} actions={actions}
    title={`${greeting}${firstName ? (greeting === "Hi" ? ` ${firstName}` : `, ${firstName}`) : ""}`} titleProps={{ "data-testid": "home-greeting-line" }}
    line={<><span className="home-day">{day}</span>{orgName && <span data-testid="home-org-name"> · {orgName}</span>}</>} />;
}
