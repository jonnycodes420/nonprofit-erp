// Writes pledges-due-dates.xlsx: Donors and Pledges (keyed by Constituent ID). The Pledges sheet gives each pledge
// its own due date (2027-03-31, 2027-06-30) and one row with Amount $0 and pledge_total 1200, as the fleet's file
// did (MONEY-2 item 5). Made-up people. node make.cjs
const path = require("path");
const XLSX = require(path.join(__dirname, "../../../../client/node_modules/xlsx"));
const wb = XLSX.utils.book_new();
const add = (name, rows) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
add("Donors", [["Constituent ID", "First Name", "Last Name", "Email"],
  ["C-701", "Hesper", "Vandermeer", "hesper.vandermeer@fixture.invalid"],
  ["C-702", "Lucan", "Ottershaw", "lucan.ottershaw@fixture.invalid"],
  ["C-703", "Isolde", "Brackwater", "isolde.brackwater@fixture.invalid"]]);
add("Pledges", [["Constituent ID", "Due Date", "Amount", "pledge_total", "Fund"],
  ["C-701", "2027-03-31", "$500.00", "", "General"],
  ["C-702", "2027-06-30", "$250.00", "", "General"],
  ["C-703", "2027-09-30", "$0.00", "1200", "Building"]]);
XLSX.writeFile(wb, path.join(__dirname, "pledges-due-dates.xlsx"));
