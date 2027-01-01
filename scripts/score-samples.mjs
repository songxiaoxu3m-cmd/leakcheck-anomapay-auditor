// Score OCR extraction + audit verdict on the fictional samples against
// ground truth. Run: node scripts/score-samples.mjs
import { readFile } from "node:fs/promises";
import { createWorker } from "tesseract.js";
import { extractFields } from "../src/extract.js";
import { auditPayment } from "../src/audit.js";

const truth = JSON.parse(await readFile("public/samples/ground_truth.json", "utf8"));
const worker = await createWorker("eng", 1, {
  langPath: "public/ocr",
  gzip: true,
  cacheMethod: "none",
});
let fieldsOk = 0, fieldsTotal = 0, verdictsOk = 0;
for (const [name, t] of Object.entries(truth)) {
  const t0 = Date.now();
  const { data } = await worker.recognize(`public/samples/${name}.png`);
  const ms = Date.now() - t0;
  const x = extractFields(data.text);
  const audit = auditPayment({
    amount: x.amount, token: x.token, note: x.note,
    recipientEvmAddress: x.evmAddresses[0] || null,
    shieldedRecipientPresent: x.shieldedRecipientPresent,
    ambiguous: x.ambiguous, ambiguityReason: x.ambiguityReason,
  });
  const checks = {
    amount: x.amount === t.amount,
    token: x.token === t.token,
    evm: (x.evmAddresses[0]?.toLowerCase() || null) === (t.evm?.toLowerCase() || null), // hex is case-insensitive; OCR may flip checksum casing
    email: (x.emails[0] || null) === t.email,
    verdict: audit.verdict === t.expected_verdict,
  };
  for (const [k, ok] of Object.entries(checks)) {
    fieldsTotal++; if (ok) fieldsOk++;
    if (k === "verdict" && ok) verdictsOk++;
  }
  console.log(`${name}: OCR ${ms}ms conf=${Math.round(data.confidence)} ` +
    `amount=${x.amount} ${x.token} evm=${x.evmAddresses[0] || "-"} email=${x.emails[0] || "-"} ` +
    `note="${x.note}" score=${audit.score} verdict=${audit.verdict} (expected ${t.expected_verdict}) ` +
    `checks=${Object.entries(checks).map(([k, v]) => `${k}:${v ? "ok" : "MISS"}`).join(" ")}`);
}
await worker.terminate();
console.log(`TOTAL fields ${fieldsOk}/${fieldsTotal}, verdicts ${verdictsOk}/${Object.keys(truth).length}`);
