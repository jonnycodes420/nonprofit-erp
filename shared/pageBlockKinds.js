// shared/pageBlockKinds.js · FIX-299. THE BLOCKS A PAGE DRAWS, AND WHICH SPAN THE WHOLE WIDTH.
//
// Part of the one widget registry (pageWidgets.js), which reads `full` from here. It is its own file because a donor's phone
// draws blocks without the editor's names, hints and starting words, which are the rest of the registry. A page block
// missing here is refused by tests/pages1.test.js. Email-only blocks are not here: no page draws one.
export const PAGE_BLOCKS = {
  hero: true, richtext: true, image: false, gallery: false, stats: false, funds: false, campaign: false, impact:
  false, quote: false, staff: false, faq: false, video: true, recentgifts: false, countdown: false,
  matchchallenge: false, opportunities: true, shiftpicker: true, volsignup: true, volwaiver: false, volimpact:
  false, volquote: false, groupsignup: false, pageheader: true, goalbar: true, memberlevels: true, pagefooter:
  true, give: true, mygiving: false,
};
