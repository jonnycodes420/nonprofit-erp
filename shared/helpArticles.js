// shared/helpArticles.js · SPLIT-6. The help articles are data now:
// shared/help/articles.json (generated, like shared/help/docs.json, by
// support/buildIndex.mjs). This file only hands that data to the server's help
// search (routes/agent.js), so the route reads exactly as it did. The app never
// imports it: the help panel fetches the JSON when it opens.
import { createRequire } from "module";
export const HELP_ARTICLES = createRequire(import.meta.url)("./help/articles.json");
