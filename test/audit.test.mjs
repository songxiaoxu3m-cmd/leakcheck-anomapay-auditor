import { test } from "node:test";
import assert from "node:assert/strict";
import { auditPayment, amountLinkability, scanMetadata } from "../src/audit.js";
import { extractFields } from "../src/extract.js";
import { createReceipt, verifyReceipt, amountRange, auditHashOf } from "../src/receipt.js";

const PAY = "7xK9mP2qExamplePayAddressForTestsOnlyNotReal1111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111";
const EVM = "0x742d35Cc6634C0532925a3b844Bc454e4438f44e";

// --- audit: clean vs leaky ---
test("clean shielded payment scores 0 and GO", () => {
  const r = auditPayment({ amount: "100", token: "USDT", note: "thanks",
    recipientPayAddress: PAY, payAddressValid: true });
  assert.equal(r.score, 0); assert.equal(r.verdict, "GO");
});
test("screenshot clean case (shielded recipient shown) GO", () => {
  const r = auditPayment({ amount: "100", token: "USDT", note: "thanks", shieldedRecipientPresent: true });
  assert.equal(r.verdict, "GO"); assert.ok(r.score < 20);
});
test("public 0x recipient is critical STOP", () => {
  const r = auditPayment({ amount: "250", token: "USDT", recipientEvmAddress: EVM });
  assert.equal(r.verdict, "STOP");
  assert.ok(r.findings.some(f => f.id === "public-recipient" && f.severity === "critical"));
});
test("invalid Pay Address checksum is critical STOP", () => {
  const r = auditPayment({ amount: "100", recipientPayAddress: PAY, payAddressValid: false });
  assert.equal(r.verdict, "STOP");
});
test("email + invoice + odd amount stacks to STOP", () => {
  const r = auditPayment({ amount: "137.42", token: "USDT", shieldedRecipientPresent: true,
    note: "invoice INV-2027-0042 budi.santoso@example.com" });
  assert.equal(r.verdict, "STOP"); assert.ok(r.score >= 50);
  assert.ok(r.findings.some(f => f.id === "email"));
  assert.ok(r.findings.some(f => f.id === "invoice"));
});
test("address reuse flagged high", () => {
  const r = auditPayment({ amount: "100", recipientPayAddress: PAY, payAddressValid: true,
    seenPayAddresses: [PAY] });
  assert.ok(r.findings.some(f => f.id === "address-reuse"));
  assert.equal(r.verdict, "CAUTION");
});
test("self-pay flagged", () => {
  const r = auditPayment({ amount: "100", recipientPayAddress: PAY, payAddressValid: true, ownPayAddress: PAY });
  assert.ok(r.findings.some(f => f.id === "self-pay"));
});
test("ambiguous target always STOP (VisionPsy planner)", () => {
  const r = auditPayment({ amount: "100", shieldedRecipientPresent: true,
    ambiguous: true, ambiguityReason: "conflicting amounts" });
  assert.equal(r.verdict, "STOP");
});
test("no recipient cannot GO clean", () => {
  const r = auditPayment({ amount: "100", note: "hi" });
  assert.ok(r.findings.some(f => f.id === "no-recipient")); assert.ok(r.score > 0);
});
test("phone digits in note flagged", () => {
  assert.ok(scanMetadata("call +62 812-3456-7890").some(f => f.id === "phone"));
});
test("identifying link params flagged high", () => {
  assert.ok(scanMetadata("https://pay.example/x?email=a@b.com&invoice=9")
    .some(f => f.id === "url" && f.severity === "high"));
});
test("amount linkability ladder", () => {
  assert.equal(amountLinkability("100").points, 0);
  assert.ok(amountLinkability("137.42").points >= 16);
  assert.ok(amountLinkability("0.123456").points >= 22);
  assert.ok(amountLinkability("50.50").points < amountLinkability("137.42").points);
});

// --- extraction ---
test("extract clean sample OCR text", () => {
  const x = extractFields("Send privately\nAmount\n100 USDT\nRecipient Pay Address\n7xK9mP2q ... f3Qa8Z (shielded)\nNote\nthanks");
  assert.equal(x.amount, "100"); assert.equal(x.token, "USDT");
  assert.equal(x.shieldedRecipientPresent, true); assert.equal(x.ambiguous, false);
});
test("extract leaky sample OCR text", () => {
  const x = extractFields("Amount\n137.42 USDT\nRecipient Pay Address\n9dR4tW8n ... k2Lm5B (shielded)\nNote\ninvoice INV-2027-0042 budi.santoso@example.com");
  assert.equal(x.amount, "137.42"); assert.deepEqual(x.emails, ["budi.santoso@example.com"]);
});
test("extract public address sample OCR text", () => {
  const x = extractFields(`Amount\n250 USDT\nRecipient address\n${EVM}\nNote\nrent January`);
  assert.deepEqual(x.evmAddresses, [EVM]); assert.equal(x.shieldedRecipientPresent, false);
});
test("conflicting amounts are ambiguous, amount withheld", () => {
  const x = extractFields("Amount 100 USDT\nFee total 137.42 USDT");
  assert.equal(x.ambiguous, true); assert.equal(x.amount, null);
});
test("twin 0x addresses are ambiguous", () => {
  const x = extractFields(`${EVM} 0x0000000000000000000000000000000000000001`);
  assert.equal(x.ambiguous, true);
});

// --- receipt ---
test("receipt round-trip verifies, opens only range", async () => {
  const audit = auditPayment({ amount: "137.42", shieldedRecipientPresent: true, note: "x" });
  const hash = await auditHashOf(audit, { amount: "137.42", token: "USDT" });
  const { receipt, opening } = await createReceipt({
    amount: "137.42", token: "USDT", recipientPayAddress: PAY, auditHash: hash, period: "2027-01" });
  assert.equal(receipt.amountRange, "100–500");
  assert.ok(!JSON.stringify(receipt).includes("137.42"));
  assert.ok(!JSON.stringify(receipt).includes(PAY));
  assert.equal(await verifyReceipt(receipt, { amount: "137.42", recipientPayAddress: PAY, salt: opening.salt }), true);
});
test("receipt tamper: wrong amount fails", async () => {
  const { receipt, opening } = await createReceipt({
    amount: "137.42", token: "USDT", recipientPayAddress: PAY, auditHash: "a".repeat(64) });
  assert.equal(await verifyReceipt(receipt, { amount: "137.43", recipientPayAddress: PAY, salt: opening.salt }), false);
});
test("receipt tamper: wrong recipient fails", async () => {
  const { receipt, opening } = await createReceipt({
    amount: "100", token: "USDT", recipientPayAddress: PAY, auditHash: "b".repeat(64) });
  assert.equal(await verifyReceipt(receipt, { amount: "100", recipientPayAddress: PAY + "x", salt: opening.salt }), false);
});
test("receipt tamper: forged audit hash fails", async () => {
  const { receipt, opening } = await createReceipt({
    amount: "100", token: "USDT", recipientPayAddress: PAY, auditHash: "c".repeat(64) });
  const forged = { ...receipt, auditHash: "d".repeat(64) };
  assert.equal(await verifyReceipt(forged, { amount: "100", recipientPayAddress: PAY, salt: opening.salt }), false);
});
test("amount ranges", () => {
  assert.equal(amountRange("5"), "0–10");
  assert.equal(amountRange("100"), "50–100");
  assert.equal(amountRange("999999"), "100000+");
});
test("missing amount never verdicts GO (messy OCR fail-safe)", () => {
  const a = auditPayment({ amount: null, token: null, note: "" });
  assert.notEqual(a.verdict, "GO");
  assert.ok(a.findings.some((f) => f.id === "amount-missing"));
});
