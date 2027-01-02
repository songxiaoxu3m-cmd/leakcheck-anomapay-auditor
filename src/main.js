import { auditPayment } from "./audit.js";
import { extractFields } from "./extract.js";
import { createReceipt, verifyReceipt, auditHashOf } from "./receipt.js";
import { createKeyringAndAddress, validatePayAddress } from "./sdk.js";
import { buildSandboxPayload } from "./payload.js";
import { ocrImage } from "./ocr.js";
import { overlayBoxes } from "./overlay.js";

const $ = (id) => document.getElementById(id);
const state = {
  ownPayAddress: null,
  seenPayAddresses: [],
  lastAudit: null,       // {audit, extracted}
  lastAuditHash: null,
  receipt: null,
  opening: null,
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function renderFindings(el, audit) {
  el.innerHTML = audit.findings.map((f) => `
    <li class="${esc(f.severity)}">
      <span class="sev">${f.severity}${f.points ? ` · +${f.points}` : ""}</span>
      <strong>${esc(f.title)}</strong><br>${esc(f.detail)}
      ${f.fix ? `<br><span class="fix">Fix: ${esc(f.fix)}</span>` : ""}
    </li>`).join("");
}

async function showAudit(audit, extracted, sourceLabel) {
  state.lastAudit = { audit, extracted };
  state.lastAuditHash = await auditHashOf(audit, extracted);
  $("audit-result").hidden = false;
  const v = $("verdict");
  v.textContent = audit.verdict;
  v.className = `verdict ${audit.verdict}`;
  $("score").textContent = audit.score;
  const fill = $("score-fill");
  fill.style.width = `${audit.score}%`;
  fill.style.background = audit.verdict === "STOP" ? "var(--stop)"
    : audit.verdict === "CAUTION" ? "var(--caution)" : "var(--go)";
  const bits = [];
  if (extracted?.amount) bits.push(`amount ${extracted.amount} ${extracted.token}`);
  if (extracted?.evmAddresses?.length) bits.push(`public address ${extracted.evmAddresses[0].slice(0, 10)}…`);
  if (extracted?.emails?.length) bits.push(`email ${extracted.emails[0]}`);
  if (extracted?.note) bits.push(`note “${extracted.note}”`);
  $("extracted").textContent =
    `${sourceLabel} · extracted: ${bits.join(" · ") || "no fields"} · audit hash ${state.lastAuditHash.slice(0, 16)}…`;
  renderFindings($("findings"), audit);
  if (extracted?.amount) {
    $("r-amount").value = extracted.amount;
    if (extracted.token) $("r-token").value = extracted.token;
  }
}

// Finding overlay: colored boxes over the exact leaked pixels. Positions are
// percentages of the image's natural size, so they track display scaling.
// Additive only — a value OCR didn't read exactly simply gets no box.
function clearOverlay() { $("overlay").innerHTML = ""; }
function renderOverlay(boxes) {
  const img = $("preview");
  const W = img.naturalWidth, H = img.naturalHeight;
  if (!W || !H || !boxes.length) { clearOverlay(); return 0; }
  const pad = 4;
  $("overlay").innerHTML = boxes.map((b) => {
    const left = Math.max(0, ((b.bbox.x0 - pad) / W) * 100);
    const top = Math.max(0, ((b.bbox.y0 - pad) / H) * 100);
    const width = Math.min(100 - left, ((b.bbox.x1 - b.bbox.x0 + pad * 2) / W) * 100);
    const height = Math.min(100 - top, ((b.bbox.y1 - b.bbox.y0 + pad * 2) / H) * 100);
    return `<span class="box ${esc(b.severity)}" data-label="${esc(b.label)}"
      style="left:${left}%;top:${top}%;width:${width}%;height:${height}%">
      <span class="tag">${esc(b.label)}</span></span>`;
  }).join("");
  return boxes.length;
}
function showPreview(src) {
  const img = $("preview");
  clearOverlay();
  img.src = src;
  $("preview-wrap").hidden = false;
}

async function auditText(text, sourceLabel, ocrWords = null) {
  const x = extractFields(text);
  let payAddressValid = null;
  let recipientPayAddress = null;
  if (x.payAddressCandidates.length === 1) {
    recipientPayAddress = x.payAddressCandidates[0];
    try { payAddressValid = (await validatePayAddress(recipientPayAddress)).valid; }
    catch { payAddressValid = null; }
  }
  const audit = auditPayment({
    amount: x.amount, token: x.token, note: x.note,
    recipientPayAddress, payAddressValid,
    recipientEvmAddress: x.evmAddresses[0] || null,
    shieldedRecipientPresent: x.shieldedRecipientPresent,
    ambiguous: x.ambiguous, ambiguityReason: x.ambiguityReason,
    seenPayAddresses: state.seenPayAddresses,
    ownPayAddress: state.ownPayAddress,
  });
  await showAudit(audit, x, sourceLabel);
  if (ocrWords) {
    const boxes = overlayBoxes(x, audit, text, ocrWords);
    const drawn = renderOverlay(boxes);
    if (drawn) {
      $("ocr-status").textContent +=
        ` ${drawn} leaked value${drawn === 1 ? "" : "s"} boxed on the screenshot.`;
    }
  } else {
    clearOverlay();
  }
  return audit;
}

async function auditImage(source, label) {
  $("ocr-status").textContent = "Reading screenshot locally (OCR)… first run loads the bundled OCR engine.";
  const t0 = performance.now();
  try {
    const { text, confidence, words } = await ocrImage(source, (p) => {
      $("ocr-status").textContent = `Reading screenshot locally… ${Math.round(p * 100)}%`;
    });
    const ms = Math.round(performance.now() - t0);
    $("ocr-status").textContent =
      `OCR done in ${ms} ms, mean confidence ${Math.round(confidence)}%. Image never left this tab.`;
    // Overlay percentages need the image's natural size; wait for load.
    const img = $("preview");
    if (!img.complete || !img.naturalWidth) {
      await new Promise((r) => { img.onload = r; img.onerror = r; });
    }
    await auditText(text, label, words);
  } catch (err) {
    $("ocr-status").textContent =
      `OCR failed in this browser (${err.message}). Use the paste-text fallback below — labeled, not faked.`;
  }
}

// Samples
for (const btn of document.querySelectorAll("[data-sample]")) {
  btn.addEventListener("click", async () => {
    const name = btn.dataset.sample;
    showPreview(`${import.meta.env.BASE_URL}samples/${name}.png`);
    $("drop-hint").textContent = `Fictional sample: ${name}.png`;
    await auditImage(`${import.meta.env.BASE_URL}samples/${name}.png`, `sample ${name}`);
  });
}

// Drop / file
const drop = $("drop");
drop.addEventListener("click", () => $("file").click());
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("drag"); });
drop.addEventListener("dragleave", () => drop.classList.remove("drag"));
drop.addEventListener("drop", async (e) => {
  e.preventDefault(); drop.classList.remove("drag");
  const file = e.dataTransfer.files[0];
  if (file) await handleFile(file);
});
$("file").addEventListener("change", async (e) => {
  if (e.target.files[0]) await handleFile(e.target.files[0]);
});
async function handleFile(file) {
  const url = URL.createObjectURL(file);
  showPreview(url);
  $("drop-hint").textContent = file.name;
  await auditImage(file, "your screenshot");
}

// Paste fallback
$("paste-audit").addEventListener("click", async () => {
  $("ocr-status").textContent = "Auditing pasted text (fallback path, no OCR).";
  await auditText($("paste").value, "pasted text");
});

// SDK keyring
$("make-keyring").addEventListener("click", async () => {
  $("sdk-status").textContent = "Initializing AnomaPay SDK ARM WASM…";
  const t0 = performance.now();
  try {
    const { keyring, payAddress, valid } = await createKeyringAndAddress();
    state.keyring = keyring;
    state.ownPayAddress = payAddress;
    const ms = Math.round(performance.now() - t0);
    $("sdk-status").textContent =
      `SDK ready in ${ms} ms. Pay Address ${payAddress.length} chars, SDK checksum valid: ${valid}.`;
    const el = $("pay-address");
    el.textContent = payAddress;
    el.hidden = false;
    const { decoded } = await validatePayAddress(payAddress);
    $("decoded").textContent = "Decoded by SDK: " +
      Object.entries(decoded).map(([k, v]) => `${k} (${v})`).join(" · ");
  } catch (err) {
    $("sdk-status").textContent = `SDK failed to initialize in this browser: ${err.message}`;
  }
});

// Form audit (supporting)
$("form-audit").addEventListener("click", async () => {
  const recipient = $("f-recipient").value.trim();
  let payAddressValid = null;
  if (recipient) {
    try { payAddressValid = (await validatePayAddress(recipient)).valid; }
    catch { payAddressValid = null; }
  }
  const audit = auditPayment({
    amount: $("f-amount").value, token: $("f-token").value,
    note: $("f-note").value, link: $("f-link").value,
    recipientPayAddress: recipient || null, payAddressValid,
    seenPayAddresses: state.seenPayAddresses,
    ownPayAddress: state.ownPayAddress,
  });
  if (recipient && payAddressValid) state.seenPayAddresses.push(recipient);
  $("form-result").hidden = false;
  const v = $("form-verdict");
  v.textContent = audit.verdict;
  v.className = `verdict ${audit.verdict}`;
  $("form-score").textContent = audit.score;
  renderFindings($("form-findings"), audit);
  await showAudit(audit, { amount: $("f-amount").value, token: $("f-token").value }, "form audit");
});

// Receipt
$("make-receipt").addEventListener("click", async () => {
  if (!state.ownPayAddress) {
    $("receipt-status").textContent = "Create your Pay Address in step 2 first — the receipt binds to it.";
    return;
  }
  if (!state.lastAuditHash) {
    $("receipt-status").textContent = "Run an audit in step 1 or 3 first — the receipt binds to its hash.";
    return;
  }
  const amount = $("r-amount").value.trim();
  if (!amount) { $("receipt-status").textContent = "Enter the exact amount (it stays private)."; return; }
  const recipientPayAddress = $("r-recipient").value.trim() || state.ownPayAddress;
  try {
    const { valid } = await validatePayAddress(recipientPayAddress);
    if (!valid) { $("receipt-status").textContent = "Recipient Pay Address fails SDK checksum validation — receipt not created."; return; }
  } catch (err) { $("receipt-status").textContent = `SDK validation failed: ${err.message}`; return; }
  const { receipt, opening } = await createReceipt({
    amount, token: $("r-token").value,
    recipientPayAddress,
    auditHash: state.lastAuditHash,
  });
  state.receiptRecipient = recipientPayAddress;
  state.receipt = receipt;
  state.opening = opening;
  $("receipt-status").textContent =
    "Public receipt below — safe to share. Your opening (exact amount + salt) stays in this tab.";
  const out = $("receipt-out");
  out.textContent = JSON.stringify(receipt, null, 2);
  out.hidden = false;
  $("verify-receipt").hidden = false;
  $("tamper-receipt").hidden = false;
  $("verify-status").textContent = "";
});
$("verify-receipt").addEventListener("click", async () => {
  const ok = await verifyReceipt(state.receipt, {
    amount: state.opening.amount, recipientPayAddress: state.receiptRecipient, salt: state.opening.salt });
  $("verify-status").textContent = ok
    ? "Verified: opening matches the commitment, range, recipient fingerprint, and audit hash."
    : "Verification FAILED.";
});
$("tamper-receipt").addEventListener("click", async () => {
  const tampered = (Number(state.opening.amount) + 0.01).toFixed(2);
  const ok = await verifyReceipt(state.receipt, {
    amount: tampered, recipientPayAddress: state.receiptRecipient, salt: state.opening.salt });
  $("verify-status").textContent = ok
    ? "Tamper test FAILED to catch the change (this would be a bug)."
    : `Tamper caught: amount ${tampered} does not verify against the commitment.`;
});

// Sandbox transfer payload (real SDK transfer layer, never submitted)
$("build-payload").addEventListener("click", async () => {
  if (!state.keyring) {
    $("payload-status").textContent = "Create your keyring in step 2 first — the payload is authorized by it.";
    return;
  }
  const amount = $("r-amount").value.trim();
  if (!amount) {
    $("payload-status").textContent = "Enter the amount in step 4 first (it auto-fills from the last audit).";
    return;
  }
  const recipientPayAddress = $("r-recipient").value.trim() || state.ownPayAddress;
  $("payload-status").textContent = "Building payload with TransferBuilder / ParametersDraftResolver / PayloadBuilder…";
  try {
    const summary = await buildSandboxPayload({
      senderKeyring: state.keyring,
      recipientPayAddress,
      amount,
      tokenSymbol: $("r-token").value,
    });
    $("payload-status").textContent =
      `Sandbox payload built locally in ${summary.buildMs} ms: ` +
      `${summary.consumedCount} consumed → ${summary.createdCount} created ` +
      `(${summary.receiverAmount} ${summary.token} to recipient + ${summary.changeAmount} ${summary.token} change). ` +
      `Not submitted — submission needs Heliax backend credentials and real funds.`;
    const out = $("payload-out");
    out.textContent = JSON.stringify(summary, null, 2);
    out.hidden = false;
  } catch (err) {
    $("payload-status").textContent = `Payload build failed: ${err.message}`;
  }
});
