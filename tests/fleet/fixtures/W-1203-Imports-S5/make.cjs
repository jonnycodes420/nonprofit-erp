// Writes workbook-with-pledges.xlsx: Read Me, Donors (keyed by Constituent ID), Gifts (keyed by it, no
// names) and Pledges (keyed by it, with the $777 promise). Made-up people. node make.cjs
const path = require("path");
const XLSX = require(path.join(__dirname, "../../../../client/node_modules/xlsx"));
const wb = XLSX.utils.book_new();
const add = (name, rows) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
add("Read Me", [["Exported from our old system"], ["Three sheets: Donors, Gifts, Pledges"]]);
add("Donors", [["Constituent ID", "First Name", "Last Name", "Email"],
  ["C-501", "Marisol", "Thornquist", "marisol.thornquist@fixture.invalid"],
  ["C-502", "Desmond", "Arkwright", "desmond.arkwright@fixture.invalid"],
  ["C-503", "Philippa", "Ravensworth", "philippa.ravensworth@fixture.invalid"],
  ["C-504", "Augustin", "Pellow", "augustin.pellow@fixture.invalid"]]);
add("Gifts", [["Constituent ID", "Gift Date", "Gift Amount", "Fund"],
  ["C-501", "2026-03-04", "$250.00", "General"], ["C-502", "2026-04-11", "$100.00", "General"],
  ["C-503", "2026-05-20", "$1,500.00", "Building"], ["C-504", "2026-06-02", "$40.00", "General"]]);
add("Pledges", [["Constituent ID", "Date", "Amount", "Fund"],
  ["C-502", "2026-09-01", "$777.00", "Building"], ["C-504", "2026-10-15", "$300.00", "General"]]);
XLSX.writeFile(wb, path.join(__dirname, "workbook-with-pledges.xlsx"));
