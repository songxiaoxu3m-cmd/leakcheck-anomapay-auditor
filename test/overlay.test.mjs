import { test } from "node:test";
import assert from "node:assert/strict";
import { leakTargets, matchTargetsToWords, overlayBoxes } from "../src/overlay.js";

const word = (text, x0, y0, x1 = x0 + 80, y1 = y0 + 20) =>
  ({ text, confidence: 95, bbox: { x0, y0, x1, y1 } });

const auditB = { findings: [
  { id: "amount-linkability", severity: "high", points: 16 },
  { id: "email", severity: "critical", points: 25 },
  { id: "invoice", severity: "high", points: 18 },
] };
const extractedB = { amount: "137.42", token: "USDT",
  emails: ["budi.santoso@example.com"], evmAddresses: [],
  note: "invoice INV-2027-0042 budi.santoso@example.com" };

test("overlay: exact word matches produce boxes with finding severity", () => {
  const words = [
    word("Amount", 10, 10), word("137.42", 110, 10), word("USDT", 210, 10),
    word("invoice", 10, 50), word("INV-2027-0042", 110, 50),
    word("budi.santoso@example.com", 10, 90, 320, 110),
  ];
  const boxes = overlayBoxes(extractedB, auditB, "invoice INV-2027-0042", words);
  assert.equal(boxes.length, 3);
  const byLabel = Object.fromEntries(boxes.map((b) => [b.label, b]));
  assert.equal(byLabel["email"].severity, "critical");
  assert.equal(byLabel["invoice ref"].severity, "high");
  assert.equal(byLabel["invoice ref"].bbox.x0, 110); // ID token only, not "invoice INV-…"
  assert.equal(byLabel["amount"].bbox.x0, 110);
});

test("overlay: no fuzzy boxes — misread or split values get no box", () => {
  const words = [
    word("137.42", 110, 10),
    word("INV-2027-004Z", 110, 50),          // OCR misread: must not box
    word("budi.santoso@example", 10, 90),    // truncated email: must not box
    word(".com", 330, 90),
  ];
  const boxes = overlayBoxes(extractedB, auditB, "", words);
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].label, "amount");
});

test("overlay: clean screen produces no targets and no boxes", () => {
  const audit = { findings: [
    { id: "shielded-recipient", severity: "ok", points: 0 },
    { id: "amount-round", severity: "ok", points: 0 },
  ] };
  const extracted = { amount: "100", token: "USDT", emails: [], evmAddresses: [], note: "thanks" };
  assert.equal(leakTargets(extracted, audit, "100 USDT thanks").length, 0);
  assert.equal(overlayBoxes(extracted, audit, "", [word("100", 10, 10)]).length, 0);
});

test("overlay: phone split across same-line words matches as one box", () => {
  const audit = { findings: [{ id: "phone", severity: "high", points: 20 }] };
  const extracted = { amount: null, emails: [], evmAddresses: [],
    note: "call me +62 812-3456-7890" };
  const words = [word("call", 10, 10), word("me", 100, 10),
    word("+62", 150, 10), word("812-3456-7890", 220, 10, 420, 30)];
  const boxes = overlayBoxes(extracted, audit, "", words);
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].bbox.x0, 150);
  assert.equal(boxes[0].bbox.x1, 420);
});

test("overlay: amount with thousands comma matches OCR token", () => {
  const audit = { findings: [{ id: "amount-linkability", severity: "high", points: 16 }] };
  const extracted = { amount: "1250.50", emails: [], evmAddresses: [], note: "" };
  const boxes = overlayBoxes(extracted, audit, "", [word("1,250.50", 10, 10), word("USDT", 120, 10)]);
  assert.equal(boxes.length, 1);
});

test("overlay: public 0x address exact match, case-insensitive hex", () => {
  const audit = { findings: [{ id: "public-recipient", severity: "critical", points: 30 }] };
  const addr = "0x742d35Cc6634C0532925a3b844Bc454e4438f44e";
  const extracted = { amount: "250", emails: [], evmAddresses: [addr], note: "rent January" };
  const boxes = overlayBoxes(extracted, audit, "",
    [word(addr.toLowerCase(), 10, 10, 700, 30)]);
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].severity, "critical");
  // A different address on screen is never boxed.
  assert.equal(matchTargetsToWords(leakTargets(extracted, audit, ""),
    [word("0x0000000000000000000000000000000000000001", 10, 10, 700, 30)]).length, 0);
});
