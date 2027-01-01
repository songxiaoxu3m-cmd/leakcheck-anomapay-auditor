// Probe: can SDK 2.0.1 build a shielded transfer payload locally (sandbox)?
// Shim fetch() for file:// WASM like sdk-probe.mjs.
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
await sdk.initSdk();

const VERIFYING_KEY = "bcab4a348e091a47923a602d09d79077ff8a31f227355c9acdf628b6900db9f3";
const FORWARDER = "0x4902fdf89caa9f5957892367fe6ef2fa65daa607";
const USDT = { address: "0x55d398326f99059ff775485246999027b3197955", decimals: 18, name: "Tether USD", symbol: "USDT", network: "bsc", feeEnabled: true };

const sender = sdk.createUserKeyring();
const receiver = sdk.createUserKeyring();
const receiverAddr = sdk.getPayAddressFromKeyring(receiver);
console.log("receiver pay address valid:", sdk.isValidPayAddress(receiverAddr));
console.log("keyring nullifierKeyPair keys:", Object.keys(sender.nullifierKeyPair));

const tb = await sdk.TransferBuilder.init(VERIFYING_KEY);
console.log("TransferBuilder.init ok, digest:", tb.client.digest);

// Sandbox input resource: mint pair created locally, never deposited.
const mint = tb.client.createMintResources({
  userAddress: "0x000000000000000000000000000000000000dEaD",
  forwarderAddress: FORWARDER,
  token: USDT.address,
  quantity: 150n * 10n ** 18n,
  keyring: sender,
});
console.log("createMintResources ok; created encode keys:", Object.keys(mint.createdResource.encode()));
const encoded = mint.createdResource.encode();
console.log("encoded quantity:", String(encoded.quantity), "isEphemeral:", encoded.isEphemeral);

const appResource = { ...encoded, chainId: 56, network: "bsc", erc20TokenAddress: USDT.address, forwarder: FORWARDER };
const chain = { chainId: 56, network: "bsc", forwarderAddress: FORWARDER, transferLogicVerifyingKey: VERIFYING_KEY, tokens: [USDT] };
const resolver = new sdk.ParametersDraftResolver(
  tb, sdk.extractUserPublicKeys(sender), sender.nullifierKeyPair.nk, chain);
resolver.addReceiver({
  type: "AnomaAddress",
  userPublicKeys: sdk.decodePayAddress(receiverAddr),
  quantity: 100n * 10n ** 18n,
  token: USDT,
});
const resolved = resolver.build([appResource]);
console.log("resolved intents:", resolved.intents.map((i) => ("consume" in i ? "consume" : "create")).join(","));
const params = new sdk.PayloadBuilder(resolved)
  .withAuthorization(sender.authorityKeyPair.privateKey)
  .build();
const json = JSON.stringify(params, (k, v) => (typeof v === "bigint" ? v.toString() : v));
console.log("payload resources:", params.resources.length,
  "| consumed:", sdk.getConsumedResources(params).length,
  "| created:", sdk.getCreatedResources(params).length,
  "| json bytes:", json.length);
console.log("created witness keys:", sdk.getCreatedResources(params).map((r) => Object.keys(r.witnessData).join("/")).join(" | "));
