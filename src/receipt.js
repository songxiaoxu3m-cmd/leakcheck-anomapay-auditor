// Selective-disclosure receipt, bound to a real SDK Pay Address and to the
// hash of the screenshot audit that approved the payment. Not a bare hash of
// an amount: the commitment covers amount + token + recipient Pay Address +
// audit hash + salt, while the public receipt only opens an amount range,
// the token, and the period. A third party (accountant/auditor) can verify
// the receipt matches the commitment when the owner reveals amount+salt,
// without the receipt itself naming the recipient or the exact amount.
//
// Uses WebCrypto SHA-256, available in browsers and Node >= 19, so the exact
// code path is unit-tested in Node.

const enc = new TextEncoder();

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function amountRange(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return "unknown";
  const buckets = [10, 50, 100, 500, 1000, 5000, 10000, 50000, 100000];
  let lo = 0;
  for (const hi of buckets) {
    if (n <= hi) return `${lo}–${hi}`;
    lo = hi;
  }
  return "100000+";
}

function randomSaltHex(bytes = 16) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function canonical({ amount, token, recipientPayAddress, auditHash, salt }) {
  return ["leakcheck-receipt-v1", amount, token, recipientPayAddress, auditHash, salt].join("|");
}

/**
 * createReceipt({amount, token, recipientPayAddress, auditHash, period})
 * -> { receipt (public, shareable), opening (private: amount + salt) }
 */
export async function createReceipt({ amount, token, recipientPayAddress, auditHash, period }) {
  if (!recipientPayAddress) throw new Error("receipt must be bound to a recipient Pay Address");
  if (!auditHash) throw new Error("receipt must be bound to an audit hash");
  const salt = randomSaltHex();
  const commitment = await sha256Hex(
    canonical({ amount: String(amount), token, recipientPayAddress, auditHash, salt }));
  const receipt = {
    kind: "leakcheck-selective-disclosure-receipt",
    version: 1,
    token,
    amountRange: amountRange(amount),
    period: period || new Date().toISOString().slice(0, 7),
    auditHash,
    // Fingerprint of the recipient Pay Address: lets the owner prove later
    // which address it was, without publishing the address itself.
    recipientFingerprint: (await sha256Hex(recipientPayAddress)).slice(0, 16),
    commitment,
  };
  return { receipt, opening: { amount: String(amount), salt } };
}

/**
 * verifyReceipt(receipt, {amount, recipientPayAddress, salt}) -> boolean
 * Recomputes the commitment and the range/fingerprint claims. Any tampering
 * with amount, recipient, audit hash, or salt fails verification.
 */
export async function verifyReceipt(receipt, { amount, recipientPayAddress, salt }) {
  if (!receipt || receipt.kind !== "leakcheck-selective-disclosure-receipt") return false;
  if (amountRange(amount) !== receipt.amountRange) return false;
  const fingerprint = (await sha256Hex(recipientPayAddress)).slice(0, 16);
  if (fingerprint !== receipt.recipientFingerprint) return false;
  const commitment = await sha256Hex(canonical({
    amount: String(amount), token: receipt.token,
    recipientPayAddress, auditHash: receipt.auditHash, salt,
  }));
  return commitment === receipt.commitment;
}

/** Hash of an audit result, so a receipt is bound to the exact audit run. */
export async function auditHashOf(audit, extracted) {
  return sha256Hex(JSON.stringify({
    score: audit.score, verdict: audit.verdict,
    findings: audit.findings.map((f) => f.id),
    amount: extracted?.amount ?? null, token: extracted?.token ?? null,
    note: extracted?.note ?? null, emails: extracted?.emails ?? [],
    evmAddresses: extracted?.evmAddresses ?? [],
    payAddressCandidates: extracted?.payAddressCandidates ?? [],
  }));
}
