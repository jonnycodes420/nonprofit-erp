// DonorFilters.jsx · LIST-1. FILTER THE LIST BY ANYTHING STEWARD KNOWS.
//
// A filter is a list of conditions, each a field, a way of matching and a
// value, joined by AND or OR. The server runs them (GET /donors?where=), so
// the count, every page, the export and a group saved from them are the same
// people. Each condition shows as a chip she can take off (donors/filterChips.js).
import { FilterSuggest } from "./donors/FilterSuggest";   // FLOWS-20
import { useState, useMemo } from "react";
import { T } from "./shared";
import DateInput from "./inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import { amountReads } from "../lib/amountInput";
import AmountInput from "./inputs/AmountInput";   // FIX-70 item 4: the one money box

// ── Shared consts ───────────────────────────────────────────────────────────
const ctl = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 10px", color: T.ink, fontSize: 12.5, outline: "none", fontFamily: "inherit", boxSizing: "border-box" };
const btn = { background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 12px", color: T.ink, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" };
const primary = { ...btn, background: T.greenDk, border: "none", color: T.onFill, fontWeight: 700 };
const groupHead = { fontSize: 10.5, fontWeight: 800, color: T.ink3, margin: "10px 0 3px" };

function emptyValue(input) {
  if (input === "daterange" || input === "moneyrange") return { from: "", to: "" };
  if (input === "zipmiles") return { zip: "", miles: "10" };
  return "";
}
function valueReady(input, v) {
  if (input === "none") return true;
  if (input === "moneyrange") return !!v && amountReads(v.from) && amountReads(v.to) && !!(String(v.from).trim() || String(v.to).trim());   // FIX-70 item 4
  if (input === "money") return amountReads(v) && String(v ?? "").trim() !== "";
  if (input === "daterange") return !!(v && (String(v.from).trim() || String(v.to).trim()));
  if (input === "zipmiles") return !!(v && String(v.zip).trim() && Number(v.miles) > 0);
  return String(v ?? "").trim() !== "";
}

function ValueInput({ input, value, onChange, options, onEnter = null }) {
  if (input === "none") return null;
  if (input === "daterange") return (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
      <DateInput aria-label="From" value={value.from || ""} onChange={e => onChange({ ...value, from: e.target.value })} style={ctl} />
      <span style={{ fontSize: 12, color: T.ink3 }}>to</span>
      <DateInput aria-label="To" value={value.to || ""} onChange={e => onChange({ ...value, to: e.target.value })} style={ctl} />
    </span>
  );
  if (input === "moneyrange") return (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
      <AmountInput aria-label="From dollars" value={value.from} onChange={e => onChange({ ...value, from: e.target.value })} placeholder="$ least" style={{ ...ctl, width: 100 }} />
      <span style={{ fontSize: 12, color: T.ink3 }}>and</span>
      <AmountInput aria-label="To dollars" value={value.to} onChange={e => onChange({ ...value, to: e.target.value })} placeholder="$ most" style={{ ...ctl, width: 100 }} />
    </span>
  );
  if (input === "zipmiles") return (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
      <input type="number" min="1" aria-label="Miles" value={value.miles} onChange={e => onChange({ ...value, miles: e.target.value })} style={{ ...ctl, width: 70 }} />
      <span style={{ fontSize: 12, color: T.ink3 }}>miles of zip</span>
      <input aria-label="Zip" value={value.zip} onChange={e => onChange({ ...value, zip: e.target.value })} placeholder="40502" style={{ ...ctl, width: 90 }} />
    </span>
  );
  if (input === "select") return (
    <select aria-label="Value" data-testid="filter-value" value={value} onChange={e => onChange(e.target.value)} style={{ ...ctl, minWidth: 160 }}>
      <option value="">Choose one</option>
      {(options || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
  if (input === "money") return (
    <span onKeyDown={e => { if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); } }}>
      <AmountInput data-testid="filter-value" aria-label="Value" value={value} onChange={e => onChange(e.target.value)} placeholder="Dollars" style={{ ...ctl, minWidth: 120 }} /></span>
  );
  const type = input === "number" ? "number" : input === "date" ? "date" : "text";
  return (
    <input data-testid="filter-value" aria-label="Value" type={type} value={value} onChange={e => onChange(e.target.value)}
      onKeyDown={e => { if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); } }}
      placeholder={input === "list" ? "Separate with commas" : ""}
      style={{ ...ctl, minWidth: input === "list" ? 200 : 120 }} />
  );
}

// ── THE BUILDER ─────────────────────────────────────────────────────────────
// FIX-102: the inside of the Filters panel's "Any other detail" (donors/FiltersPanel.jsx). The panel around it opens, closes
// and clears; the chips are on the list's line of filters.
export function FilterBuilder({ setup, where, setWhere, onBack }) {
  const filterable = useMemo(() => (setup.fields || []).filter(f => f.filter && Array.isArray(f.filter.ops) && f.filter.ops.length), [setup]);
  const [q, setQ] = useState("");
  const [field, setField] = useState(null);
  const [op, setOp] = useState("");
  const [value, setValue] = useState("");
  const conds = (where && where.conditions) || [];
  const join = where && where.join === "or" ? "or" : "and";
  const ops = field ? field.filter.ops.filter(o => o.input !== "zipmiles" || setup.hasGeocoding) : [];
  const opDef = ops.find(o => o.op === op) || null;
  const needle = q.trim().toLowerCase();
  const shown = needle ? filterable.filter(f => f.label.toLowerCase().includes(needle) || (f.group || "").toLowerCase().includes(needle)) : filterable;
  const groups = [...(setup.groups || []), ...[...new Set(filterable.map(f => f.group))].filter(g => !(setup.groups || []).includes(g))];

  const pickField = f => {
    const first = f.filter.ops.filter(o => o.input !== "zipmiles" || setup.hasGeocoding)[0];
    setField(f); setOp(first ? first.op : ""); setValue(emptyValue(first ? first.input : "text"));
  };
  const pickOp = o => { setOp(o); const d = ops.find(x => x.op === o); setValue(emptyValue(d ? d.input : "text")); };
  const add = () => {
    if (!field || !opDef || !valueReady(opDef.input, value)) return;
    const cond = { field: field.key, op: opDef.op };
    if (opDef.input !== "none") cond.value = typeof value === "string" ? value.trim() : value;
    setWhere({ join, conditions: [...conds, cond] });
    onBack();
  };

  return (
    <div data-testid="filter-panel">
      {!field ? <>
        <input autoFocus data-testid="filter-field-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Filter by" aria-label="Filter by" style={{ ...ctl, width: "100%" }} />
        <div style={{ maxHeight: 320, overflowY: "auto", marginTop: 4 }}>
          {groups.map(g => {
            const list = shown.filter(f => f.group === g);
            if (!list.length) return null;
            return (
              <div key={g}>
                <div style={groupHead}>{g}</div>
                {list.map(f => (
                  <button key={f.key} type="button" data-testid={`filter-field-${f.key}`} onClick={() => pickField(f)} title={f.sentence || ""}
                    style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", padding: "6px 4px", fontSize: 13, color: T.ink, cursor: "pointer", fontFamily: "inherit" }}>
                    {f.label}
                  </button>
                ))}
              </div>
            );
          })}
          {!shown.length && <div style={{ fontSize: 13, color: T.ink3, padding: "10px 4px" }}>No field matches that.</div>}
        </div>
        <button type="button" data-testid="filter-back" onClick={onBack} style={{ ...btn, marginTop: 12 }}>Back</button>
      </> : <>
        <div style={{ fontSize: 13, fontWeight: 700, color: T.ink, marginBottom: 8 }}>{field.label}</div>
        {field.sentence && <div style={{ fontSize: 12, color: T.ink3, marginBottom: 8, lineHeight: 1.5 }}>{field.sentence}</div>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select data-testid="filter-op" aria-label="How it matches" value={op} onChange={e => pickOp(e.target.value)} style={ctl}>
            {ops.map(o => <option key={o.op} value={o.op}>{o.label}</option>)}
          </select>
          {opDef && <ValueInput input={opDef.input} value={value} onChange={setValue} options={field.filter.options} onEnter={add} />}
        </div>
        {opDef && opDef.input === "text" && <FilterSuggest filter={field.filter} value={value} onPick={setValue} />}
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button type="button" onClick={() => { setField(null); setOp(""); setValue(""); }} style={btn}>Back</button>
          <div style={{ flex: 1 }} />
          <button type="button" data-testid="filter-apply" onClick={add} disabled={!opDef || !valueReady(opDef.input, value)}
            style={{ ...primary, opacity: !opDef || !valueReady(opDef.input, value) ? 0.55 : 1 }}>Add filter</button>
        </div>
      </>}
    </div>
  );
}
