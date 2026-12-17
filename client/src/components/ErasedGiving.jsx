// client/src/components/ErasedGiving.jsx · FIX-63 item 6. WHY FINANCE'S TOTAL AND THE DONORS TAB'S DIFFER.
// The server writes the line (shared/numbers/allGifts.js erasedLine); the amount opens the gifts it is made of.
import { Figure } from "./Figure";

export default function ErasedGiving({ line }) {
  if (!line) return null;
  return <span data-testid="erased-giving">{" "}<Figure variant="inline" kind="money" value={line.amount} label="Gifts of erased people" source={{ key: "gifts-erased", params: {} }} /> {line.rest}</span>;
}
