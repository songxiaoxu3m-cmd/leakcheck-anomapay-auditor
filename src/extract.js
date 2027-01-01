// Deterministic field extraction from OCR text (or pasted text fallback).
// Pure module, unit-tested in Node. Extraction never guesses: conflicting
// amounts/addresses are reported as ambiguity so the planner can STOP,
// exactly like the VisionPsy screenshot auditor stops on twin targets.

const AMOUNT_RE = /(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*(USDT|USDC|BNB|BUSD|DAI)\b/gi;
const EVM_RE = /\b0x[0-9a-fA-F]{40}\b/g;
// Pay Addresses in SDK 2.0.1 are ~184 chars, Base58-ish alphabet. OCR rarely
// survives 184 chars intact, so we detect long token candidates and let the
// SDK checksum be the judge; a truncated candidate is reported as such.
const LONG_TOKEN_RE = /[1-9A-HJ-NP-Za-km-z]{60,}/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const NOTE_RE = /(?:note|memo|message)\s*[:\-]?\s*\n?\s*(.+)/i;

export function extractFields(rawText) {
  const text = String(rawText || "");
  const amounts = [];
  for (const m of text.matchAll(AMOUNT_RE)) {
    amounts.push({ amount: m[1].replace(/,/g, ""), token: m[2].toUpperCase() });
  }
  const uniqueAmounts = [...new Map(amounts.map((a) => [`${a.amount}|${a.token}`, a])).values()];

  const evmAddresses = [...new Set(text.match(EVM_RE) || [])];
  const longTokens = [...new Set(text.match(LONG_TOKEN_RE) || [])]
    .filter((t) => !evmAddresses.some((a) => a.includes(t)));
  const emails = [...new Set(text.match(EMAIL_RE) || [])];
  const noteMatch = text.match(NOTE_RE);
  const note = noteMatch ? noteMatch[1].trim() : "";

  const ambiguities = [];
  if (uniqueAmounts.length > 1) {
    ambiguities.push(
      `conflicting amounts on screen: ${uniqueAmounts.map((a) => `${a.amount} ${a.token}`).join(" vs ")}`);
  }
  if (evmAddresses.length > 1) {
    ambiguities.push(`multiple public 0x addresses on screen (${evmAddresses.length})`);
  }
  if (longTokens.length > 1) {
    ambiguities.push(`multiple Pay-Address-like strings on screen (${longTokens.length})`);
  }

  return {
    amounts: uniqueAmounts,
    amount: uniqueAmounts.length === 1 ? uniqueAmounts[0].amount : null,
    token: uniqueAmounts.length === 1 ? uniqueAmounts[0].token : null,
    evmAddresses,
    payAddressCandidates: longTokens,
    emails,
    note,
    shieldedRecipientPresent: /pay address/i.test(text) && !/0x[0-9a-fA-F]{40}/.test(text),
    ambiguous: ambiguities.length > 0,
    ambiguityReason: ambiguities.join("; "),
  };
}
