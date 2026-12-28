// Page key (routes.js `page`) → component.
// LANDING-6: Home, Who we are, How we help and The Steward way are the front door (../front/);
// /book (Talk with us) is book.jsx, restyled.
import FrontHome from "../front/Home";
import { FrontAbout, FrontHelp, FrontWay } from "../front/Inner";
import { Pricing } from "./pricing";
import { Platform, Crm, Volunteer, Agent, Connections, Onboarding, Features, Feature } from "./product";
import { Developers } from "./developers";
import { Why, Move, MoveSpreadsheet, MoveCrm, MoveGivingPlatform, For, Audience, Security, Leadership, Partners, Contact } from "./why";
import { Book } from "./book";
import { Status, Subprocessors, YourData, Dpa } from "./trust";
import { Tools, ToolLostAndFound, ToolRetention, ToolLapsed, ToolThermometer, ToolLybuntFinder, ToolThankYouLetter } from "./tools";
import { Resources, Guides, Guide, Templates, Articles, Article, Glossary, GlossaryTerm, Faq, Help, HelpArticle, WhatsNew, Research, LegalAccessibility } from "./resources";

export const PAGES = {
  home: FrontHome, about: FrontAbout, howWeHelp: FrontHelp, stewardWay: FrontWay, pricing: Pricing,
  platform: Platform, crm: Crm, volunteer: Volunteer, agent: Agent, connections: Connections, developers: Developers, onboarding: Onboarding,
  features: Features, feature: Feature,
  why: Why, leadership: Leadership, move: Move, moveSpreadsheet: MoveSpreadsheet, moveCrm: MoveCrm, moveGivingPlatform: MoveGivingPlatform,
  for: For, audience: Audience, security: Security, partners: Partners, contact: Contact, book: Book,
  resources: Resources, guides: Guides, guide: Guide, templates: Templates, articles: Articles, article: Article,
  glossary: Glossary, glossaryTerm: GlossaryTerm, faq: Faq, help: Help, helpArticle: HelpArticle, whatsNew: WhatsNew,
  tools: Tools, toolLostAndFound: ToolLostAndFound, toolRetention: ToolRetention, toolLapsed: ToolLapsed, toolThermometer: ToolThermometer, toolLybunt: ToolLybuntFinder, toolThankYou: ToolThankYouLetter, research: Research,
  status: Status, subprocessors: Subprocessors, yourData: YourData, dpa: Dpa,
  legalAccessibility: LegalAccessibility,
};

// The pages drawn on the front door's dark ground, under the clear nav.
export const FRONT_PAGES = new Set(["home", "about", "howWeHelp", "stewardWay", "book"]);
