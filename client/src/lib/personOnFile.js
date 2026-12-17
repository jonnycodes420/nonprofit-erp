import { donorHref } from "./appUrls";
// HONEST-16 item 2 · SOMEBODY ON FILE IS SHOWN BEFORE A SECOND RECORD IS MADE (server/donors/personOnFile.js, a 409
// person_on_file). "add", "open" (their record, in a tab beside the form unless the form opens it itself) or null.
export const isPersonOnFile = e => !!e && (e.code === "person_on_file" || (e.body && e.body.code === "person_on_file"));
export async function askPersonOnFile(askConfirm, e, open = p => window.open(donorHref(p.id), "_blank", "noopener")) {
  const q = (e && e.body) || e || {}, first = (q.others || [])[0];
  const said = await askConfirm({ title: "Already in Steward?", body: q.sentence, yes: "Add anyway", alt: first ? "Open them" : undefined, no: "Back to the form" });
  if (said === "alt" && first) { open(first); return "open"; }
  return said === true ? "add" : null;
}

// A form that adds a person and no gift: send(answers) posts it, and the question is put once. null: nothing was added.
export async function addAsking(send, askConfirm) {
  try { return await send({}); }
  catch (e) {
    if (!isPersonOnFile(e)) throw e;
    return (await askPersonOnFile(askConfirm, e)) === "add" ? send({ confirmNew: true }) : null;
  }
}
