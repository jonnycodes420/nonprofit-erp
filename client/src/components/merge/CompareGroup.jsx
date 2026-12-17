// client/src/components/merge/CompareGroup.jsx · FIX-63 item 4. THREE RECORDS OF ONE PERSON, COMPARED IN ONE PASS.
//
// The fleet: "Data Health's Compare pairs only two of three records in a cluster, so one merge pass doesn't clear it."
// The compare screen opens on the first two; when she merges them it opens again on the kept record and the next one,
// until the group is one record. Closing part way leaves the merges already made, each with its own Undo.
import { useState } from "react";
import { CompareModal } from "../DataHealth";

// `ids`: every record in the group, the one to keep first.
export function CompareGroup({ ids, onClose, onMerged }) {
  const [at, setAt] = useState({ kept: ids[0], next: 1 });
  const of = ids.length - 1;
  const [said, setSaid] = useState("");
  return (
    <CompareModal key={at.next} pair={{ a: at.kept, b: ids[at.next], keep: at.next > 1 ? at.kept : undefined }} step={of > 1 ? { n: at.next, of } : null}
      onClose={() => (said ? onMerged(said) : onClose())}
      onMerged={(sentence, r) => {
        if (at.next >= of) return onMerged(of > 1 ? `${ids.length} records are one now. ${sentence}` : sentence);
        setSaid(`${at.next} of ${of} merged. ${sentence}`);
        setAt({ kept: r.keptId, next: at.next + 1 });
      }} />
  );
}
