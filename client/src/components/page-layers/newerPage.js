// page-layers/newerPage.js · FIX-165. SOMEBODY SAVED A NEWER VERSION OF THIS PAGE WHILE SHE HAD IT OPEN.
// Nothing of hers was written. The box says who saved it, when, and what is different, and offers to open it. It never
// writes over the newer one, and offers no copy: a copy of a page is a second public link. What changed and who did it are
// the server's (server/give/pageVersion.js). Downloaded only when it is asked.
import { askConfirm } from "../ConfirmDialog";

// "Sam published it at 2:04 PM." or, on another day, "Sam published it on December 27 at 4:12 PM."
function savedWords(by, today = new Date()) {
  if (!by.at) return "";
  const d = new Date(by.at), year = d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" };
  const day = d.toDateString() === today.toDateString() ? "" : `on ${d.toLocaleDateString("en-US", { month: "long", day: "numeric", ...year })} `;
  return `${by.me ? "You" : by.name ? by.name.trim().split(/\s+/)[0] : "Somebody"} ${by.published ? "published" : "saved"} it ${day}at ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.`;
}

// true: open the newer page.
export function askNewerPage(e, publishing) {
  const by = e.by || {}, said = [savedWords(by), e.said].filter(Boolean).join(" ");
  return askConfirm({
    title: by.me ? "You saved a newer version of this page" : `${by.name || "Somebody"} changed this page while you had it open`,
    body: `${said ? said + "\n\n" : ""}${publishing ? "Nothing was published. Open the newer page, check it, then publish." : "Your last change isn't saved. Open the newer page and make it there."}`,
    yes: "Open the newer page", no: "Not now",
  });
}
