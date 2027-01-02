# Measured results — LeakCheck (1–2 January 2027, local machine, Node 24)

Current headline numbers (Round 2 + Round 3 below): **32/32 unit tests,
OCR extraction 27/30 fields, 6/6 verdicts** on 3 clean + 3 messy fictional
samples, misses published. The first sections are the Round 1 chronology
(22 tests, 3 samples) and are superseded by the Round 2/3 sections.

All numbers below were actually run; commands are in the README.

## Round 1 unit tests — 22/22 pass (superseded: 32/32, see Round 3)

`npm test` (node:test): audit clean/leaky/public-recipient/invalid-checksum/
reuse/self-pay/ambiguity-STOP/metadata/amount-ladder, extraction incl.
twin-address ambiguity, receipt round-trip + 3 tamper cases + ranges.

## Round 1 extraction vs ground truth — 15/15 fields, 3/3 verdicts (superseded: 27/30, 6/6, see Round 2)

`node scripts/score-samples.mjs` — OCR (bundled tesseract.js, local assets)
+ extraction + audit on the 3 fictional samples:

| Sample | OCR time | Mean conf. | Extracted amount | Email | Public 0x | Leak score | Verdict (expected) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| sample-clean | 544 ms | 92% | 100 USDT ✓ | — ✓ | — ✓ | 0 | GO (GO) ✓ |
| sample-leaky-note | 681 ms | 92% | 137.42 USDT ✓ | budi.santoso@example.com ✓ | — ✓ | 59 | STOP (STOP) ✓ |
| sample-public-address | 489 ms | 89% | 250 USDT ✓ | — ✓ | 0x742d…f44e exact ✓ | 32 | STOP (STOP) ✓ |

Note text extracted exactly on all three ("thanks",
"invoice INV-2027-0042 budi.santoso@example.com", "rent January").
Caveat: samples are clean rendered screens; real-world screenshots will
score worse. Ambiguous extraction STOPs rather than guessing.

## AnomaPay SDK — real WASM crypto verified

`node scripts/sdk-probe.mjs` (fetch shim for `file://` WASM in Node;
browsers fetch the same `.wasm` over HTTP):

- `initSdk` (ARM Rust WASM) initialized in 19 ms
- `createUserKeyring` → `getPayAddressFromKeyring`: 184-char Pay Address,
  `PAY_ADDRESS_BYTE_LENGTH = 135`
- `isValidPayAddress(own) = true`; tampered address `= false`; garbage `= false`
- `decodePayAddress` returns authority/discovery/encryption public keys +
  nullifier key commitment
- Two keyrings produce different addresses
- `encodePayAddress(decodePayAddress(addr)) === addr` (round-trip)

Production build (`npm run build`) succeeds and emits the ARM WASM asset
(536 kB, 174 kB gzip); `vite preview` serves index, WASM, OCR assets, and
samples with HTTP 200.

## Browser end-to-end — production build, headless Chromium

Served `dist/` via `vite preview`, drove the real page (Playwright,
chromium-headless-shell): Sample B → STOP score 59 (OCR 1,184 ms first run
incl. engine load, conf. 92%); Sample A → GO score 0; Sample C → STOP
score 32; "Create keyring" → SDK ready in 79 ms, 184-char Pay Address,
checksum valid, decode + encode round-trip shown; receipt created bound to
that Pay Address + audit hash, verify passed, +0.01 tamper caught.
Zero page errors. Full-page screenshot saved in the project library
(`visual/leakcheck-e2e.png`).

## Not verified / not claimed

- Shielded settlement (mint/transfer/burn): needs Heliax backend/indexer
  credentials + real funds. Not attempted, not faked.
- OCR quality on real, messy screenshots: measured on 3 deliberately messy
  fictional screens in Round 2 (27/30 fields overall, misses published);
  real-world screenshots can still extract worse. Paste-text fallback is
  provided and labeled.

## Round 2 (red-team fixes, same day) — sandbox payload + messy samples

### SDK transfer layer builds an authorized payload locally

`node scripts/payload-probe.mjs` and unit tests in `test/payload.test.mjs`
(real SDK 2.0.1, ARM WASM): `TransferBuilder.init(verifyingKey)` →
`createMintResources` (fictional sandbox note, 150 USDT) →
`ParametersDraftResolver` (receiver = SDK-decoded Pay Address, 100 USDT) →
`PayloadBuilder.withAuthorization(...).build()`:

- Resolved intents: `consume, create, create` — 1 consumed note,
  2 created resources (100 USDT to recipient + 50 USDT change back to sender)
- Backend `Parameters` payload: 3 resources, 2,772 bytes JSON,
  created witness kind `TokenTransferPersistent` on both outputs
- Invalid recipient Pay Address and missing keyring are rejected before building
- **Not submitted, no funds**: the input note is minted locally and never
  deposited; submission needs Heliax backend credentials + real funds.
  Pinned BSC forwarder/verifying-key constants carry a provenance note in
  `src/payload.js` (public integrator documentation; backend config
  endpoint returned HTTP 451 from the build region, not fetched live).

### Messy third-party-style samples — 27/30 fields, 6/6 verdicts overall

Three deliberately messy fictional screens added (small fonts, clutter,
speckle noise, blur/rotation): explorer-like page, chat share, wallet
confirm. `node scripts/score-samples.mjs` over all 6 samples:

| Sample | OCR time | Mean conf. | Extracted | Score | Verdict (expected) | Misses |
| --- | --- | --- | --- | --- | --- | --- |
| sample-bscscan-like | 756 ms | 83% | conflicting amounts (1,250.50 USDT vs 0.00042 BNB fee) → amount null; To-address exact | 85 | STOP (STOP) ✓ | From-address OCR read `8bal…` (l for 1), so only 1 of 2 public addresses extracted — evm field MISS, verdict still STOP via ambiguity |
| sample-chat-share | 358 ms | 88% | amount/note bubbles dropped by OCR entirely | 25 | CAUTION (CAUTION) ✓ | amount + token MISS (phone-number note also unread) |
| sample-wallet-confirm | 624 ms | 92% | 0.485 BNB exact, memo PO-8841 read | 34 | CAUTION (CAUTION) ✓ | none |

Honest failure found and fixed: before the fix, sample-chat-share scored
10 and verdicted **GO** — a false clean bill because OCR dropped the
amount bubble. The planner now adds an `amount-missing` finding: a screen
whose amount cannot be extracted can never verdict GO (unit-tested).
After the fix: 27/30 fields, 6/6 verdicts across clean + messy samples;
the 3 field misses above stand as published.

### Unit tests — 26/26 pass

`npm test`: previous 22 + amount-missing fail-safe + 3 sandbox-payload
tests (quantity parsing, consume/create/change shape, rejection paths).

### Browser end-to-end round 2 — zero page errors

`npm run build && node scripts/e2e.mjs` (dist/ served locally, headless
Chromium via CDP, script now in repo): Sample B STOP/59, Sample E
CAUTION/25, Sample A GO, keyring SDK ready in 100 ms (184-char Pay
Address, checksum valid), receipt verify passed, +0.01 tamper caught,
sandbox payload built in-browser in 13 ms (1 consumed → 2 created,
100 USDT recipient + 50 USDT change, not submitted). Zero page errors.

## Round 3 (2 January 2027) — finding overlay boxes + README pack

Leaked values are now boxed in color directly on the screenshot: OCR word
bounding boxes (tesseract.js `blocks` output) are matched to leak findings
by exact value only (`src/overlay.js`, pure + unit-tested). No fuzzy or
guessed positions — a value OCR misread or split gets no box, and the
findings list remains the source of truth. Audit/verdict/extraction logic
unchanged. Measured in headless Chromium against the production build
(`npm run build && node scripts/e2e.mjs`, zero page errors):

| Sample | Verdict | Overlay boxes drawn |
| --- | --- | --- |
| A sample-clean | GO | 0 (clean screen, correctly none) |
| B sample-leaky-note | STOP/59 | 3 — email (critical), invoice ref (high), amount (high) |
| C sample-public-address | STOP/32 | 2 — public 0x (critical), amount (low) |
| D sample-bscscan-like | STOP/32 | 0 — browser OCR did not read a leaked value exactly enough to box; findings list still reports the leak |
| E sample-chat-share | CAUTION/25 | 0 — amount/note bubbles dropped by OCR (published miss), nothing exact to box |
| F sample-wallet-confirm | CAUTION/34 | 2 — invoice ref (high), amount (high) |

Unit tests now **32/32** (26 previous + 6 overlay-matching: exact match,
no-fuzzy-box, clean-screen-none, phone split across words, comma amount,
0x case-insensitive hex). README gained the live demo URL, a hero
screenshot (`docs/demo.png`), LICENSE (MIT) and NOTICE (tesseract.js +
AnomaPay SDK, Apache-2.0).
