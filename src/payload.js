// Shielded transfer payload builder (SANDBOX) on the real AnomaPay SDK
// transfer layer: TransferBuilder + ParametersDraftResolver + PayloadBuilder
// from @anomaorg/anoma-app-sdk@2.0.1, running in the browser.
//
// What is real: resource creation (createMintResources), UTXO selection,
// change calculation, nonce derivation, witness data, and authorization
// signing all execute in the official SDK / ARM WASM, producing the exact
// backend `Parameters` payload shape.
//
// What is sandbox: the input resource is a fictional note minted locally
// (never deposited), and the payload is NEVER submitted. Submission to the
// AnomaPay backend still needs Heliax-issued credentials plus real funds.
//
// Constants: SDK 2.0.1 ships no hardcoded BSC chain config; forwarder and
// transfer-logic verifying key normally come from the credentialed backend
// network configuration. The values below are pinned from public integrator
// documentation (two independent public hackathon repos agree on both);
// the backend configuration endpoint returned HTTP 451 from the build
// region on 2027-01-01, so they were not fetched live. They only label the
// sandbox payload's logic/label refs — nothing is sent anywhere.
import { loadSdk } from "./sdk.js";

export const SANDBOX_CHAIN = {
  chainId: 56,
  network: "bsc",
  forwarderAddress: "0x4902fdf89caa9f5957892367fe6ef2fa65daa607",
  transferLogicVerifyingKey:
    "bcab4a348e091a47923a602d09d79077ff8a31f227355c9acdf628b6900db9f3",
};

// BSC ERC-20s are 18-decimal (unlike their Ethereum counterparts).
export const SANDBOX_TOKENS = {
  USDT: { address: "0x55d398326f99059ff775485246999027b3197955", decimals: 18, name: "Tether USD", symbol: "USDT", network: "bsc", feeEnabled: true },
  USDC: { address: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", decimals: 18, name: "USD Coin", symbol: "USDC", network: "bsc", feeEnabled: true },
  BNB: { address: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", decimals: 18, name: "Wrapped BNB", symbol: "WBNB", network: "bsc", feeEnabled: true },
};

export function parseAmountToQuantity(amount, decimals = 18) {
  const s = String(amount ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`invalid amount: ${amount}`);
  const [whole, frac = ""] = s.split(".");
  if (frac.length > decimals) throw new Error(`amount has more than ${decimals} decimals`);
  const q = BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt(frac.padEnd(decimals, "0") || "0");
  if (q <= 0n) throw new Error("amount must be greater than 0");
  return q;
}

export function formatQuantity(q, decimals = 18) {
  const base = 10n ** BigInt(decimals);
  const whole = q / base;
  const frac = (q % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Build an authorized shielded-transfer Parameters payload locally.
 * senderKeyring: SDK UserKeyring from step 2. recipientPayAddress is
 * checksum-validated and decoded by the SDK. The fictional sandbox note
 * covers amount + a fixed 50-token change remainder so UTXO selection and
 * change creation are exercised, not bypassed.
 */
export async function buildSandboxPayload({ senderKeyring, recipientPayAddress, amount, tokenSymbol = "USDT" }) {
  const sdk = await loadSdk();
  if (!senderKeyring) throw new Error("create a keyring first (step 2)");
  if (!sdk.isValidPayAddress(recipientPayAddress || "")) {
    throw new Error("recipient Pay Address fails SDK checksum validation");
  }
  const token = SANDBOX_TOKENS[tokenSymbol] || SANDBOX_TOKENS.USDT;
  const quantity = parseAmountToQuantity(amount, token.decimals);
  const changeQuantity = 50n * 10n ** BigInt(token.decimals);

  const t0 = Date.now();
  const transferBuilder = await sdk.TransferBuilder.init(
    SANDBOX_CHAIN.transferLogicVerifyingKey);

  // Fictional input note: mint resource pair created locally, never deposited.
  const mint = transferBuilder.client.createMintResources({
    userAddress: "0x000000000000000000000000000000000000dEaD",
    forwarderAddress: SANDBOX_CHAIN.forwarderAddress,
    token: token.address,
    quantity: quantity + changeQuantity,
    keyring: senderKeyring,
  });
  const sandboxResource = {
    ...mint.createdResource.encode(),
    chainId: SANDBOX_CHAIN.chainId,
    network: SANDBOX_CHAIN.network,
    erc20TokenAddress: token.address,
    forwarder: SANDBOX_CHAIN.forwarderAddress,
  };

  const resolver = new sdk.ParametersDraftResolver(
    transferBuilder,
    sdk.extractUserPublicKeys(senderKeyring),
    senderKeyring.nullifierKeyPair.nk,
    { ...SANDBOX_CHAIN, tokens: [token] });
  resolver.addReceiver({
    type: "AnomaAddress",
    userPublicKeys: sdk.decodePayAddress(recipientPayAddress),
    quantity,
    token,
  });
  const resolved = resolver.build([sandboxResource]);
  const parameters = new sdk.PayloadBuilder(resolved)
    .withAuthorization(senderKeyring.authorityKeyPair.privateKey)
    .build();

  const consumed = sdk.getConsumedResources(parameters);
  const created = sdk.getCreatedResources(parameters);
  const json = JSON.stringify(parameters,
    (k, v) => (typeof v === "bigint" ? v.toString() : v));
  return {
    sandbox: true,
    submitted: false,
    token: token.symbol,
    receiverAmount: formatQuantity(quantity, token.decimals),
    changeAmount: formatQuantity(changeQuantity, token.decimals),
    inputNoteAmount: formatQuantity(quantity + changeQuantity, token.decimals),
    intents: resolved.intents.map((i) => ("consume" in i ? "consume" : "create")),
    consumedCount: consumed.length,
    createdCount: created.length,
    createdWitnessKinds: created.map((r) => Object.keys(r.witnessData)[0]),
    payloadBytes: new TextEncoder().encode(json).length,
    payloadSha256: await sha256Hex(json),
    buildMs: Date.now() - t0,
  };
}
