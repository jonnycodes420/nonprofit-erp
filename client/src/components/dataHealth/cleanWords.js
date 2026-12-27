// FIX-92 item 6. WHAT DATA HEALTH SAYS WHEN ITS CHECKS FIND NOTHING.
// It said "everyone has a way to reach them" with ten givers who have no mailing address listed right above it.
// queued: the suggestions above, by kind (GET /data-health/suggestions byKind), or null until they are read.
const n = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
export function cleanWords(queued) {
  if (!queued) return "These checks found nothing: no likely duplicates, and no email to look at.";
  const left = [
    [queued.gifts_no_address, k => n(k, "giver has no mailing address", "givers have no mailing address")],
    [queued.address_no_zip, k => n(k, "address is missing a ZIP", "addresses are missing a ZIP")],
    [queued.name_case, k => n(k, "name is in all capitals or all lower case", "names are in all capitals or all lower case")],
    [queued.email_bounced, k => n(k, "email bounced", "emails bounced")],
    [queued.duplicate, k => n(k, "likely duplicate", "likely duplicates")],
  ].filter(([k]) => k > 0).map(([k, say]) => say(k));
  if (!left.length) return "Nothing to tidy: no likely duplicates, every address is written the standard way, no email to look at, and everyone has a way to reach them.";
  return `These checks found nothing more than the suggestions above: ${left.join(", ")}.`;
}
