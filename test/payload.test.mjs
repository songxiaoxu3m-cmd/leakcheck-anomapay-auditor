// Sandbox transfer payload tests: real SDK transfer layer in Node.
// Shim fetch() for file:// WASM before the SDK initializes (browsers fetch
// the same .wasm over HTTP).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.startsWith("file://")) {
    const buf = await readFile(fileURLToPath(u));
    return new Response(buf, { headers: { "content-type": "application/wasm" } });
  }
  return realFetch(url, opts);
};

const { parseAmountToQuantity, formatQuantity, buildSandboxPayload } =
  await import("../src/payload.js");
const { createKeyringAndAddress } = await import("../src/sdk.js");

test("amount parsing to 18-decimal quantity", () => {
  assert.equal(parseAmountToQuantity("100"), 100n * 10n ** 18n);
  assert.equal(parseAmountToQuantity("137.42"), 13742n * 10n ** 16n);
  assert.equal(parseAmountToQuantity("0.485"), 485n * 10n ** 15n);
  assert.throws(() => parseAmountToQuantity("1,000"), /invalid amount/);
  assert.throws(() => parseAmountToQuantity("0"), /greater than 0/);
  assert.throws(() => parseAmountToQuantity("-5"), /invalid amount/);
  assert.equal(formatQuantity(13742n * 10n ** 16n), "137.42");
  assert.equal(formatQuantity(50n * 10n ** 18n), "50");
});

test("sandbox payload: consume 1, create receiver + change, authorized", async () => {
  const sender = await createKeyringAndAddress();
  const receiver = await createKeyringAndAddress();
  const s = await buildSandboxPayload({
    senderKeyring: sender.keyring,
    recipientPayAddress: receiver.payAddress,
    amount: "137.42",
    tokenSymbol: "USDT",
  });
  assert.equal(s.sandbox, true);
  assert.equal(s.submitted, false);
  assert.equal(s.consumedCount, 1);
  assert.equal(s.createdCount, 2);
  assert.deepEqual(s.intents, ["consume", "create", "create"]);
  assert.equal(s.receiverAmount, "137.42");
  assert.equal(s.changeAmount, "50");
  assert.equal(s.inputNoteAmount, "187.42");
  assert.ok(s.payloadBytes > 1000, `payload bytes ${s.payloadBytes}`);
  assert.match(s.payloadSha256, /^[0-9a-f]{64}$/);
  assert.ok(s.createdWitnessKinds.every((k) => k === "TokenTransferPersistent"));
});

test("sandbox payload rejects invalid recipient and missing keyring", async () => {
  const sender = await createKeyringAndAddress();
  await assert.rejects(
    buildSandboxPayload({ senderKeyring: sender.keyring, recipientPayAddress: "hello", amount: "10" }),
    /checksum/);
  await assert.rejects(
    buildSandboxPayload({ senderKeyring: null, recipientPayAddress: sender.payAddress, amount: "10" }),
    /keyring/);
});
