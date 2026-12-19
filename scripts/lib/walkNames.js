// scripts/lib/walkNames.js · FIX-68 item 8. THE NAMES A STAGING RUN GIVES WHAT IT MAKES.
//
// A run's own code ("Walk page mwtwyt8w") never goes in a title a screen shows: nobody can judge whether a
// page looks finished while its headline is a test code. The readable name comes from here; the code goes in
// the slug, the email address or the row's id, and a script looks its row up by that.
//
//   isRunCoded(title)   true for the walks' own old pattern only: "Walk <what>" ending in a base-36 timestamp
//                       (Date.now().toString(36): eight characters starting with "m"), with or without a commit
//                       before it. "Walk the mountain" is a sentence and stays.
//   pageTitle(n)        a fundraiser a director might name: "Winter Drive"
//   personName(n)       a made-up person
"use strict";

const SEASONS = ["Winter", "Spring", "Summer", "Fall"];
const CAUSES = ["Drive", "Appeal", "Trail Fund", "Planting Day", "Campership Fund", "Open Day", "Match Week", "Thank-You Week"];
const FIRST = ["Araminta", "Bertrand", "Clementine", "Dashiell", "Eudora", "Fitzgerald", "Guinevere", "Horatio", "Isolde", "Jocasta", "Kendrick",
  "Leopoldine", "Montgomery", "Nerissa", "Osgood", "Petronella", "Quillon", "Rosamund", "Sylvester", "Theodosia", "Ulric", "Verity", "Winifred"];
const LAST = ["Applethwaite", "Birchcroft", "Cobblewick", "Dunmarrow", "Elderfield", "Foxglade", "Greenhalge", "Hollinsworth", "Ivermere", "Juniperson",
  "Kettleburn", "Larkhollow", "Mossbridge", "Nettlefold", "Orchardson", "Pennyfeather", "Quenington", "Ravenscombe", "Saltmarshe", "Thistledown"];
const at = (list, n) => list[((Math.floor(Number(n)) % list.length) + list.length) % list.length];

const pageTitle = n => `${at(SEASONS, n)} ${at(CAUSES, Math.floor(n / SEASONS.length))}`;
// 23 and 20 share no factor, so 460 names pass before one repeats.
const personName = n => `${at(FIRST, n)} ${at(LAST, n)}`;

const CODED = /^(?:trash |qa )?walk [a-z][a-z '&-]*? (?:[0-9a-f]{7,40} )?(m[a-z0-9]{7})$/i;
function isRunCoded(title) {
  const m = String(title == null ? "" : title).trim().match(CODED);
  return !!m && (/\d/.test(m[1]) || !/[aeiou]/i.test(m[1]));   // a word has a vowel and no digit
}

module.exports = { pageTitle, personName, isRunCoded };
