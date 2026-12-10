// The reference's TEAM list. Names and titles exactly as the reference has
// them; the portraits are the real ones the previous landing page used, never
// stock photographs.
export const TEAM = [
  ["Jonathan Atkinson", "Founder, Steward", "/landing/jonathan-atkinson.png"],
  ["Winfield Bevins", "Advisor · Executive Director, Creo Arts", "/landing/winfield-bevins.jpg"],
  ["Ross Jenkins", "Advisor · Founder, Kingdom Legacy Collective", "/landing/ross-jenkins.png"],
  ["Brad Atkinson", "Advisor · Development Director, Asbury University", "/landing/brad-atkinson.jpg"],
];

// FIX-13 · WHO THE SITE SHOWS. Jonathan is deciding between the founder
// alone and all four. The Leadership page (People in lib.jsx) renders this
// list and nothing else, so the decision is this one line:
//   all four:      export const LEADERSHIP_SHOWN = TEAM;
//   founder only:  export const LEADERSHIP_SHOWN = TEAM.slice(0, 1);
// (Founder only would also want the "advisors" sentence on /leadership, the
// homepage Leadership band and the /leadership route description reworded.)
export const LEADERSHIP_SHOWN = TEAM;

// LANDING-6: the two people on Who we are (/about), word for word from the prototype. Black and white
// portraits; a colour file beside each (…-color.webp) fades in on hover once it exists.
export const TEAM_FRONT = [
  { name: "Jonathan Atkinson", role: "Founder", src: "/team/founder.webp", color: "/team/founder-color.webp", alt: "Portrait of Jonathan, Steward's founder",
    bio: "Jonathan has a heart for nonprofits and the work of development. From Wilmore, Kentucky, he leads the product, stays close to every partner, and comes home to his wife, Anna Belle, and their dog, Poppy." },
  { name: "Wes Doyle", role: "Director of partnerships", src: "/team/strategist.webp", color: "/team/strategist-color.webp", alt: "Portrait of Wes, Steward's director of partnerships", pos: "50% 8%",
    bio: "From Lexington, Kentucky, Wes felt called to serve nonprofits. With a communication degree from Asbury University, he learns your organization, brings your records over and makes sure no relationship gets lost." },
];
