// shared/inviteWords.js · FIX-252. WHAT A SCREEN SAYS ABOUT AN INVITATION: emailed, made but not emailed, or made in a
// demonstration organization, which emails nobody. Said once, for the server (server/org/inviteMail.js, routes/setup.js)
// and the screens that send invitations (Setup's Team step, Welcome, the setup plan).
import { plural } from "./countWords.js";

const listed = a => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);

export const demoInviteSentence = emails =>
  `Nothing was sent: this is the demonstration organization. In a real organization, ${emails.length === 1 ? "an invitation" : "invitations"} would have gone to ${listed(emails)}.`;

export const NOT_EMAILED = "not emailed, copy the link from Settings, Team";

// `made` is what POST /auth/invite answered for each address: { email, emailSent, emailReason }.
const inDemo = i => !i.emailSent && i.emailReason === "demo_org";
export function notEmailedSentence(made) {
  const demo = made.filter(inDemo), other = made.filter(i => !i.emailSent && !inDemo(i)).length;
  return [
    other ? `${other} ${plural(other, "invitation was", "invitations were")} made but not emailed. Copy ${plural(other, "its link", "their links")} from Settings, Team.` : "",
    demo.length ? demoInviteSentence(demo.map(i => i.email)) : "",
  ].filter(Boolean).join(" ");
}
export function invitesSentence(made) {
  const sent = made.filter(i => i.emailSent).length;
  return [sent ? `Sent ${sent} ${plural(sent, "invitation", "invitations")}.` : "", notEmailedSentence(made)].filter(Boolean).join(" ");
}

// The setup plan's line for one invitation she pressed Send on.
export const setupInviteSentence = ({ name, email, emailed, demo }) =>
  emailed ? `Invitation sent to ${name}.` : demo ? demoInviteSentence([email]) : `Invitation made for ${name}, but not emailed. Copy its link from Settings, Team.`;
