// components/SeeConnection.jsx · FIX-273, FIX-280. The way to a connection that can't be read: a link for somebody who can
// open Settings, and who to ask for everybody else. The profile's rail and Drift both end their sentence with it.
import { T } from "./shared";

export function SeeConnection({ isAdmin, onNavigate, style }) {
  return isAdmin && onNavigate
    ? <button type="button" data-testid="see-connection" onClick={() => onNavigate("settings", { section: "connections" })}
        style={{ background: "none", border: "none", padding: 0, color: T.greenText, font: "inherit", fontWeight: 700, cursor: "pointer", textAlign: "left", ...style }}>See the connection</button>
    : <span data-testid="see-connection-ask" style={style}>An admin can fix it in Settings, Connections.</span>;
}
