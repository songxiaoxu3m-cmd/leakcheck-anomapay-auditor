// LeakCheck deterministic privacy-leak audit.
// Pure module: no DOM, no network, no SDK import. The caller validates the
// Pay Address with the real AnomaPay SDK and passes the verdict in, so this
// logic is unit-testable in Node exactly as it runs in the browser.
//
// Leak score: 0 (nothing identifying) .. 100 (fully identifying).
// Verdict planner (VisionPsy pattern): STOP before sending when a critical
// leak exists or the extracted target is ambiguous; CAUTION on medium risk;
// GO only when clean. Ambiguity never resolves to GO.

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_RE = /(?:\+?\d[\d\s-]{7,}\d)/;
const INVOICE_RE = /\b(?:inv(?:oice)?|order|ref|po)[\s#:_-]*[A-Za-z0-9-]{3,}\b/i;
const EVM_ADDR_RE = /\b0x[0-9a-fA-F]{40}\b/;
const URL_RE = /https?:\/\/[^\s]+/i;
const NAME_HINT_RE = /\b(?:for|to|from|paid by|payee|payer|name)\s*[:\-]?\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?/;

export function amountLinkability(amount) {
  // Returns {points, label}. Round amounts blend into the anonymity set;
  // odd cents / long decimals are a fingerprint an observer can match
  // against an invoice, a price list, or an exchange withdrawal.
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return { points: 0, label: "unknown" };
  const cents = Math.round(n * 100);
  const frac = Math.abs(n - Math.round(n));
  if (frac === 0 && n % 100 === 0) return { points: 0, label: "round-hundred" };
  if (frac === 0 && n % 10 === 0) return { points: 2, label: "round-ten" };
  if (frac === 0) return { points: 5, label: "whole" };
  if (cents % 100 === 50 || cents % 100 === 25) return { points: 8, label: "common-fraction" };
  const decimals = (String(amount).split(".")[1] || "").replace(/0+$/, "").length;
  if (decimals >= 4) return { points: 22, label: "high-precision-fingerprint" };
  if (cents % 10 !== 0) return { points: 16, label: "odd-cents" };
  return { points: 11, label: "specific-cents" };
}

export function scanMetadata(text) {
  const t = String(text || "");
  const hits = [];
  if (EMAIL_RE.test(t)) hits.push({ id: "email", points: 25, severity: "critical",
    title: "Email address in note/link",
    detail: "An email ties this shielded payment to a real-world identity for anyone who sees the note, link, or screenshot.",
    fix: "Remove the email. Share contact details over a separate encrypted channel, never inside the payment." });
  if (INVOICE_RE.test(t)) hits.push({ id: "invoice", points: 18, severity: "high",
    title: "Invoice / order reference in note",
    detail: "An invoice or order ID lets an observer match this payment to a specific purchase or contract.",
    fix: "Replace the reference with a random one-time code you map privately, or drop it entirely." });
  const phone = t.match(PHONE_RE);
  if (phone && phone[0].replace(/\D/g, "").length >= 9) hits.push({ id: "phone", points: 20, severity: "high",
    title: "Phone-number-like digits in note/link",
    detail: "A phone number is a direct identity handle and survives every screenshot of this screen.",
    fix: "Remove the number. A Pay Address alone is enough to receive." });
  if (EVM_ADDR_RE.test(t)) hits.push({ id: "evm-address", points: 20, severity: "high",
    title: "Public 0x address exposed alongside the private payment",
    detail: "A public BNB Chain address next to a shielded payment gives observers the exact wallet to watch on BscScan.",
    fix: "Keep the 0x address out of the note/link/screenshot. Pay the Pay Address only." });
  if (URL_RE.test(t)) {
    const url = t.match(URL_RE)[0];
    const hasQuery = /[?&](name|email|user|id|ref|invoice|amount|to)=/i.test(url);
    hits.push({ id: "url", points: hasQuery ? 15 : 6, severity: hasQuery ? "high" : "medium",
      title: hasQuery ? "Payment link carries identifying query parameters" : "Payment link included",
      detail: hasQuery
        ? "Query parameters in the link can carry names, IDs, or amounts to whoever opens or logs it."
        : "Links get logged by messengers and preview bots; keep them free of identity data.",
      fix: "Share the bare Pay Address, or a link with no identity parameters." });
  }
  if (NAME_HINT_RE.test(t)) hits.push({ id: "name", points: 12, severity: "medium",
    title: "Possible personal name in note",
    detail: "A named payer/payee in the note defeats the point of a shielded transfer if the screen is shared.",
    fix: "Use a neutral label only you understand, e.g. a random two-word code." });
  return hits;
}

/**
 * auditPayment(input) -> {score, verdict, findings[]}
 * input: {
 *   amount, token, note, link,
 *   recipientPayAddress, payAddressValid (bool|null from SDK; null = unchecked),
 *   recipientEvmAddress (string|null),
 *   seenPayAddresses (array of previously used recipient addresses),
 *   ownPayAddress (string|null),
 *   ambiguous (bool: extraction found conflicting targets),
 *   ambiguityReason (string)
 * }
 */
export function auditPayment(input = {}) {
  const findings = [];
  const add = (f) => findings.push(f);

  if (input.ambiguous) {
    add({ id: "ambiguous-target", points: 40, severity: "critical",
      title: "Ambiguous payment target — planner stops",
      detail: input.ambiguityReason ||
        "Extraction found conflicting amounts or addresses. Like the VisionPsy auditor, LeakCheck stops instead of guessing which target is real.",
      fix: "Re-check the screen manually and audit one unambiguous payment at a time." });
  }

  if (input.recipientEvmAddress && EVM_ADDR_RE.test(input.recipientEvmAddress)) {
    add({ id: "public-recipient", points: 30, severity: "critical",
      title: "Recipient is a public 0x address, not a Pay Address",
      detail: "Paying a public BNB Chain address exposes sender, receiver, and amount on BscScan. The shielded pool is bypassed entirely.",
      fix: "Ask the recipient for their AnomaPay Pay Address and pay that instead." });
  }

  if (input.recipientPayAddress) {
    if (input.payAddressValid === false) {
      add({ id: "invalid-pay-address", points: 35, severity: "critical",
        title: "Pay Address fails SDK checksum validation",
        detail: "The AnomaPay SDK rejected this address (135-byte format, CRC32 checksum). Sending to a mistyped address can burn funds.",
        fix: "Re-copy the full Pay Address from the recipient; never retype it." });
    } else if (input.payAddressValid === true) {
      add({ id: "valid-pay-address", points: 0, severity: "ok",
        title: "Pay Address valid (SDK checksum passed)",
        detail: "Validated and decoded with the official @anomaorg/anoma-app-sdk in this browser.",
        fix: "" });
    }
    if (input.ownPayAddress && input.recipientPayAddress === input.ownPayAddress) {
      add({ id: "self-pay", points: 10, severity: "medium",
        title: "Recipient Pay Address is your own",
        detail: "Paying yourself is sometimes a test, but it links your deposit and withdrawal timing.",
        fix: "If this is a test, use a small round amount and a fresh keyring afterwards." });
    }
    const seen = input.seenPayAddresses || [];
    if (seen.includes(input.recipientPayAddress)) {
      add({ id: "address-reuse", points: 15, severity: "high",
        title: "Recipient Pay Address reused",
        detail: "You have paid this exact Pay Address before in this session. Reuse lets the recipient (and anyone they tell) link your payments together.",
        fix: "Ask for a fresh Pay Address per payment or per relationship." });
    }
  } else if (input.shieldedRecipientPresent) {
    add({ id: "shielded-recipient", points: 0, severity: "ok",
      title: "Recipient shown as shielded Pay Address",
      detail: "The screen pays a Pay Address (truncated for display), not a public 0x wallet.",
      fix: "" });
  } else if (!input.recipientEvmAddress) {
    add({ id: "no-recipient", points: 10, severity: "medium",
      title: "No recipient address found",
      detail: "No Pay Address or 0x address was detected, so the most important leak check could not run.",
      fix: "Paste the recipient Pay Address, or use a screenshot that shows it." });
  }

  if (!(Number(input.amount) > 0)) {
    // Fail-safe: a screen whose amount could not be extracted (messy OCR,
    // cropped screenshot) must never verdict GO — absence of evidence is
    // not evidence of a clean payment. Found by messy sample E (chat share
    // OCR dropped the amount bubble and the planner said GO).
    add({ id: "amount-missing", points: 15, severity: "medium",
      title: "Amount not extracted — cannot verify this screen",
      detail: "No payment amount was read from the screen, so the amount-linkability check could not run. A clean verdict requires a readable amount.",
      fix: "Use a clearer screenshot that shows the amount, or paste the screen text." });
  }

  const link = amountLinkability(input.amount);
  if (link.points > 0) {
    add({ id: "amount-linkability", points: link.points,
      severity: link.points >= 16 ? "high" : link.points >= 8 ? "medium" : "low",
      title: `Amount is linkable (${link.label})`,
      detail: `An amount of ${input.amount} ${input.token || ""} is distinctive. Observers match odd amounts against invoices and price lists even when the transfer itself is shielded.`,
      fix: "Round to a common amount (e.g. nearest 10) and settle the difference separately, or split into round tranches." });
  } else if (Number(input.amount) > 0) {
    add({ id: "amount-round", points: 0, severity: "ok",
      title: "Amount blends in (round number)",
      detail: "Round amounts share an anonymity set with many other payments.",
      fix: "" });
  }

  for (const hit of scanMetadata(`${input.note || ""}\n${input.link || ""}`)) add(hit);

  const score = Math.min(100, findings.reduce((s, f) => s + f.points, 0));
  const hasCritical = findings.some((f) => f.severity === "critical");
  const verdict = hasCritical || score >= 50 ? "STOP" : score >= 12 ? "CAUTION" : "GO";
  return { score, verdict, findings };
}
