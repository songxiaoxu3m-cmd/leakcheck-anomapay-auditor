// Prove the real SDK WASM crypto runs: shim fetch() for file:// URLs
// (Node's fetch cannot read local files; browsers fetch the .wasm over HTTP).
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
const sdk = await import("@anomaorg/anoma-app-sdk");
const t0 = Date.now();
await sdk.initSdk();
console.log("initSdk (ARM WASM) ok in", Date.now() - t0, "ms");
const kr = sdk.createUserKeyring();
const addr = sdk.getPayAddressFromKeyring(kr);
console.log("Pay Address chars:", addr.length, "| PAY_ADDRESS_BYTE_LENGTH:", sdk.PAY_ADDRESS_BYTE_LENGTH);
console.log("isValidPayAddress(own):", sdk.isValidPayAddress(addr));
const dec = sdk.decodePayAddress(addr);
console.log("decodePayAddress keys:", Object.keys(dec).join(", "));
const tampered = addr.slice(0, -3) + (addr.at(-3) === "A" ? "B" : "A") + addr.slice(-2);
console.log("isValidPayAddress(tampered):", sdk.isValidPayAddress(tampered));
console.log("isValidPayAddress(garbage):", sdk.isValidPayAddress("hello"));
const addr2 = sdk.getPayAddressFromKeyring(sdk.createUserKeyring());
console.log("second keyring address differs:", addr2 !== addr);
console.log("encode(decode(addr)) === addr:", sdk.encodePayAddress(dec) === addr);
