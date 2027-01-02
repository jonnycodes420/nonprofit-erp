// shared/leftOut.js · FIX-183. THE ONE LINE THAT SAYS WHO HAS NO LETTER OR LABEL, for the screen and the server.
// Who was left out of the letters or the labels, and why, in one line beside the file (FIX-183): three by name, then how many
// more. `skipped` is letterSet.js's, one entry a person.
export function leftOutWords(skipped) {
  const all = skipped || [], more = all.length - 3;
  return all.length ? `Left out ${all.length.toLocaleString("en-US")}: ${all.slice(0, 3).map(s => `${s.name} (${s.why})`).join("; ")}${more > 0 ? `; and ${more.toLocaleString("en-US")} more` : ""}.` : "";
}
