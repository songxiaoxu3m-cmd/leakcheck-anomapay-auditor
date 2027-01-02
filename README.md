# LeakCheck — AnomaPay Privacy Auditor

**BNB Chain Privacy Hackathon · AnomaPay track** ($10,000 pool, 3 winners:
$5,000 / $3,000 / $2,000). LLM-assisted entry, disclosed as such — the track
explicitly welcomes LLM-assisted projects.

**Live demo: https://leakcheck-anomapay.netlify.app/** — no account, no
wallet extension, no funds. Click *Sample B* for the 10-second version.

![LeakCheck auditing a leaky payment screenshot: leaked amount, invoice reference, and email boxed in color on the screenshot, STOP verdict](docs/demo.png)

> Track brief: *"Build a real privacy use case on BNB Chain where AnomaPay is
> the simplest integration path. Projects must use AnomaPay APIs in a
> meaningful way. A single generic swap widget or wallet button is not enough."*

## The use case

Shielded transfers hide the payment. The screenshot of the payment screen
doesn't. People share payment screens with accountants, support chats, and
social media — leaking emails, invoice IDs, odd amounts that match price
lists, and public `0x` addresses that undo the shielded pool entirely.

LeakCheck is the audit layer for AnomaPay payments on BNB Chain:

1. **Screenshot auditor (hero).** Drop a payment screenshot (or click a
   built-in fictional sample). OCR runs locally in the browser
   (bundled tesseract.js — no CDN, image never leaves the tab), fields are
   extracted deterministically, and every leak is marked per field with a
   minimum-disclosure fix — leaked values OCR reads exactly are boxed in
   color on the screenshot itself (severity-colored, exact-match only, no
   guessed positions; the findings list stays the source of truth). The planner returns **STOP / CAUTION / GO** and
   stops on ambiguous screens (conflicting amounts/addresses) instead of
   guessing — the same fail-safe pattern as our VisionPsy screenshot auditor.
2. **Real AnomaPay identity.** Keyring creation, Pay Address encoding,
   CRC32 checksum validation, and decoding run through the official
   `@anomaorg/anoma-app-sdk@2.0.1` and its ARM Rust WASM in the browser.
   This is the integration path the whole flow hangs on: the audit gates a
   payment *to a Pay Address*, the pre-send check validates the recipient
   with the SDK checksum, and the receipt binds to the SDK-generated address.
3. **Pre-send leak check.** The same deterministic audit fed by a form:
   amount linkability (odd cents are a fingerprint), metadata scan
   (email/invoice/phone/link parameters), Pay Address reuse, self-pay.
4. **Sandbox shielded-transfer payload.** The audit gates the payment, then
   the SDK's transfer layer builds it: `TransferBuilder` →
   `ParametersDraftResolver` → `PayloadBuilder.withAuthorization` run the
   real resource cryptography (mint-resource creation, UTXO selection,
   change, nonce derivation, witness data, authorization signing) in the
   browser and produce the backend `Parameters` payload. The input note is
   fictional (amount + 50 change, never deposited) and the payload is never
   submitted — submission needs Heliax credentials and real funds. SDK
   2.0.1 ships no hardcoded BSC config, so the forwarder address and
   transfer-logic verifying key are pinned from public integrator
   documentation with provenance noted in `src/payload.js`.
5. **Selective-disclosure receipt.** A WebCrypto SHA-256 commitment over
   *exact amount + token + recipient Pay Address + hash of the audit run +
   salt*. The shareable receipt opens only an amount range, token, and
   period; an accountant can verify it when the owner reveals the opening.
   Tampering with amount, recipient, or audit hash fails verification
   (unit-tested).

This maps to the brief's example territory — payments with programmable
privacy and donation/payroll-style flows where the payer must prove a
payment happened without publishing who got paid or exactly how much.

## Run it (one command)

Requires Node.js 22+ (the SDK's stated prerequisite; verified on Node 24).

```bash
npm install && npm run dev
```

Then open the printed URL. **60-second judge path:** click *Sample B*
(STOP, score 59) → *Sample E* messy chat (CAUTION, score 25) → *Sample A*
(GO, score 0) → *Create keyring + Pay Address* (real SDK WASM) → create +
verify a receipt in section 4, try the tamper button → *Build sandbox
payload* in section 5 (1 consumed → 2 created, authorized, not submitted). No account, no wallet
extension, no funds, no server. Production build: `npm run build`
(static output in `dist/`, deployable to any static host).

Tests and measured results:

```bash
npm test                        # 32 unit tests: audit, extraction, receipt, sandbox payload, overlay matching
node scripts/score-samples.mjs  # OCR extraction vs ground truth, 6 samples (3 clean + 3 messy)
node scripts/sdk-probe.mjs      # proves SDK WASM crypto runs (keyring/address)
node scripts/payload-probe.mjs  # proves SDK transfer layer builds a payload locally
npm run build && node scripts/e2e.mjs  # headless Chromium drive of dist/, zero page errors
```

See [RESULTS.md](RESULTS.md) for the measured numbers, recorded as-is.

## Architecture

| File | Role |
| --- | --- |
| `src/audit.js` | Pure deterministic leak audit + STOP/CAUTION/GO planner |
| `src/extract.js` | Pure field extraction from OCR/pasted text; ambiguity detection |
| `src/receipt.js` | Selective-disclosure receipt (WebCrypto), bound to Pay Address + audit hash |
| `src/sdk.js` | Official AnomaPay SDK: `initSdk`, `createUserKeyring`, `getPayAddressFromKeyring`, `isValidPayAddress`, `decodePayAddress` |
| `src/payload.js` | Sandbox shielded-transfer payload via SDK `TransferBuilder` / `ParametersDraftResolver` / `PayloadBuilder` (built locally, never submitted) |
| `src/ocr.js` | Bundled tesseract.js worker/core/traineddata from `/ocr/`; returns OCR word bounding boxes |
| `src/overlay.js` | Pure exact-match mapping of leak findings onto OCR word boxes (no fuzzy/guessed boxes) |
| `scripts/make_samples.py` | Renders the 6 fictional sample screenshots (3 clean + 3 messy) + ground truth |

Coded against the published SDK 2.0.1 package, not the docs: 2.0.1 exports
`initSdk` (not `initWasm`) and the keyring/address/transfer-building layer;
Pay Addresses are 184 chars / 135 bytes with CRC32.

## How this maps to the track

- **AnomaPay integration/use:** the audit gates a payment *to a Pay
  Address*; recipient validation/decoding, the receipt binding, and the
  shielded-transfer payload construction (transfer layer, section 5) all
  run through the official SDK's ARM WASM, not a reimplementation.
- **Real user value:** senders already leak identity via screenshots and
  notes today; LeakCheck catches that before the shielded payment is sent,
  and gives accountants proof without the recipient or exact amount.
- **Ease of use:** one click on a built-in sample shows the full verdict;
  no account, wallet extension, or funds needed to evaluate.
- **Quality:** deterministic modules with 32 unit tests, OCR measured
  against ground truth on 6 samples incl. messy third-party-style screens
  (27/30 fields, 6/6 verdicts, misses published), tamper-tested receipts,
  headless-browser E2E with zero page errors — see RESULTS.md.

## Honest limits

- **Settlement is not claimed.** Shielded mint/transfer/burn on BNB Chain
  needs AnomaPay backend, indexer, and Envio credentials issued by Heliax,
  plus real funds. LeakCheck does not fake transaction hashes. The section-5
  payload is built by the real SDK transfer layer from a fictional sandbox
  note and is never submitted; its pinned BSC forwarder/verifying-key
  constants come from public integrator documentation (provenance in
  `src/payload.js`), not a live backend config fetch. LeakCheck is the
  audit layer before settlement and the proof layer after it — needed
  regardless of backend access.
- OCR is measured on 3 clean + 3 messy fictional screens (see RESULTS.md):
  27/30 fields, 6/6 verdicts, with the misses published. Messy real
  screenshots can extract worse; ambiguity STOPs, a missing amount can
  never verdict GO, and a labeled paste-text fallback exists.
- The demo keyring lives only in tab memory: it is not persisted or
  exportable, closing the tab loses it, and no real funds should ever be
  sent to the displayed address. This is a hackathon auditor, not a wallet.

## Disclosure

- **LLM-assisted:** this project was built with LLM assistance, as the
  AnomaPay track explicitly allows, and is labeled so in the UI.
- **Reuse:** the audit-before-acting concept and STOP-on-ambiguity planner
  come from NodeFox's earlier ProofBoard / VisionPsy screenshot auditor
  (tested 6/6 locally in its own hackathon). All code in this repo is new;
  no ProofBoard/VisionPsy code is copied.
- Sample screenshots are fictional; no real wallet, person, or funds.

## License

MIT (see [LICENSE](LICENSE)). Third-party attribution — tesseract.js and
`@anomaorg/anoma-app-sdk` are Apache-2.0 — is in [NOTICE](NOTICE).
