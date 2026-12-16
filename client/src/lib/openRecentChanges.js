// client/src/lib/openRecentChanges.js · HONEST-16. The Recent changes panel (components/RecentChanges.jsx) loads when it is
// opened: from the profile menu or a toast's "See all". It shipped on Home's first look, which never shows it.
import { retryImport } from "./lazyRetry";

export function openRecentChanges() {
  return retryImport(() => import("../components/RecentChanges")).then(m => m.openRecentChanges());
}
