// Finding overlay matching: pure module, no DOM.
// Maps leak findings back onto OCR word bounding boxes so the UI can draw
// colored boxes over the exact pixels that leak. Additive and conservative:
// a box is produced ONLY when an OCR word (or a short same-line sequence of
// words) matches the leaked value exactly. No fuzzy matching, no guessed
// positions — if OCR split or misread the value, there is simply no box and
// the findings list remains the source of truth.

const INVOICE_RE = /\b(?:inv(?:oice)?|order|ref|po)[\s#:_-]*[A-Za-z0-9-]{3,}\b/gi;
const PHONE_RE = /(?:\+?\d[\d\s-]{7,}\d)/g;

function withCommas(amount) {
  const [int, frac] = String(amount).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac ? `${grouped}.${frac}` : grouped;
}

/**
 * leakTargets(extracted, audit, ocrText) -> [{value, variants[], severity, label}]
 * Only values that correspond to an actual leak finding become targets, so a
 * clean screen (round amount, shielded recipient) draws no boxes.
 */
export function leakTargets(extracted = {}, audit = {}, ocrText = "") {
  const findings = audit.findings || [];
  const sevOf = (ids, fallback) =>
    findings.find((f) => ids.includes(f.id))?.severity || fallback;
  const has = (id) => findings.some((f) => f.id === id);
  const targets = [];
  const push = (value, variants, severity, label) => {
    if (value) targets.push({ value, variants: [...new Set(variants.filter(Boolean))], severity, label });
  };

  for (const email of extracted.emails || []) {
    push(email, [email], sevOf(["email"], "critical"), "email");
  }
  for (const addr of extracted.evmAddresses || []) {
    push(addr, [addr], sevOf(["public-recipient", "evm-address"], "critical"), "public 0x");
  }
  if (has("invoice")) {
    const hay = `${extracted.note || ""}\n${ocrText}`;
    for (const m of hay.matchAll(INVOICE_RE)) {
      const full = m[0].trim();
      const idPart = full.split(/[\s#:_-]+/).slice(1).join("-") || full;
      // e.g. "invoice INV-2027-0042" -> box the ID token; "PO-8841" -> itself
      push(full, [idPart, full], sevOf(["invoice"], "high"), "invoice ref");
    }
  }
  if (has("phone")) {
    const hay = `${extracted.note || ""}\n${ocrText}`;
    for (const m of hay.matchAll(PHONE_RE)) {
      const phone = m[0].trim();
      if (phone.replace(/\D/g, "").length >= 9) {
        push(phone, [phone], sevOf(["phone"], "high"), "phone");
      }
    }
  }
  if (has("amount-linkability") && extracted.amount) {
    push(String(extracted.amount),
      [String(extracted.amount), withCommas(extracted.amount)],
      sevOf(["amount-linkability"], "medium"), "amount");
  }
  // Dedupe identical values (invoice regex can hit note + full text twice).
  const seen = new Set();
  return targets.filter((t) => {
    const k = t.value.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const trimWord = (s) => String(s || "").replace(/^[^\w+]+|[^\w]+$/g, "");
const norm = (s) => trimWord(s).toLowerCase();
const squash = (s) => norm(s).replace(/[\s-]+/g, "");

/**
 * matchTargetsToWords(targets, words) -> [{bbox:{x0,y0,x1,y1}, severity, label, value}]
 * words: tesseract.js word objects {text, bbox}. Exact match only: a single
 * word equal to a variant, or a same-line sequence of up to 5 words whose
 * joined text equals a variant (covers "+62 812-3456-7890" style splits).
 */
export function matchTargetsToWords(targets = [], words = []) {
  const clean = (words || []).filter((w) => w?.bbox && trimWord(w.text));
  const boxes = [];
  const usedBoxKeys = new Set();

  for (const target of targets) {
    const variants = target.variants.map((v) => ({ raw: norm(v), squashed: squash(v) }));
    let matched = false;
    // Variants are ordered most-specific first (e.g. invoice ID before the
    // full "invoice INV-…" phrase), so try each variant across all words
    // before falling back to the next.
    for (const variant of variants) {
    for (let i = 0; i < clean.length && !matched; i++) {
      for (let len = 1; len <= 5 && i + len <= clean.length; len++) {
        const seq = clean.slice(i, i + len);
        // Same-line guard for multi-word sequences: vertical centers close.
        if (len > 1) {
          const centers = seq.map((w) => (w.bbox.y0 + w.bbox.y1) / 2);
          const heights = seq.map((w) => Math.max(1, w.bbox.y1 - w.bbox.y0));
          if (Math.max(...centers) - Math.min(...centers) > Math.max(...heights)) break;
        }
        const joinedSpace = seq.map((w) => norm(w.text)).join(" ");
        const joinedTight = seq.map((w) => norm(w.text)).join("");
        const v = variant;
        const hit =
          joinedSpace === v.raw || joinedTight === v.raw.replace(/\s+/g, "") ||
          squash(joinedSpace) === v.squashed ||
          // Exact containment: OCR glued punctuation/a prefix onto the token
          // (e.g. "(0x742d…f44e)"). Still the exact value, never fuzzy.
          (len === 1 && v.raw.length >= 8 && joinedTight.includes(v.raw.replace(/\s+/g, "")));
        if (!hit) continue;
        const bbox = {
          x0: Math.min(...seq.map((w) => w.bbox.x0)),
          y0: Math.min(...seq.map((w) => w.bbox.y0)),
          x1: Math.max(...seq.map((w) => w.bbox.x1)),
          y1: Math.max(...seq.map((w) => w.bbox.y1)),
        };
        const key = `${bbox.x0},${bbox.y0},${bbox.x1},${bbox.y1},${target.label}`;
        if (!usedBoxKeys.has(key)) {
          usedBoxKeys.add(key);
          boxes.push({ bbox, severity: target.severity, label: target.label, value: target.value });
        }
        matched = true;
        break;
      }
    }
    if (matched) break;
    }
  }
  return boxes;
}

/** Convenience: extracted + audit + OCR text/words -> overlay boxes. */
export function overlayBoxes(extracted, audit, ocrText, words) {
  return matchTargetsToWords(leakTargets(extracted, audit, ocrText), words);
}
