// client/src/components/FactList.jsx · FIX-90 item 3. The facts, as every thank-you draws them: a gift's (GiftConfirmation.jsx) and a membership's (JoinedWelcome.jsx).
export default function FactList({ rows, testId = "gift-facts" }) {
  if (!rows.length) return null;
  return (
    <dl data-testid={testId} style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 16px", margin: "12px auto 4px", textAlign: "left", fontSize: 14, maxWidth: 360 }}>
      {rows.map(r => [
        <dt key={r.key + "-l"} style={{ opacity: 0.75 }}>{r.label}</dt>,
        <dd key={r.key + "-v"} data-fact={r.key} data-testid={r.key === "receipt" ? "gift-confirmation-ref" : undefined} style={{ margin: 0, fontWeight: 700 }}>{r.value}</dd>,
      ])}
    </dl>
  );
}
