// Real AnomaPay SDK integration (@anomaorg/anoma-app-sdk@2.0.1).
// Coded against the published package, not the docs: 2.0.1 exports initSdk
// (ARM Rust WASM), createUserKeyring, getPayAddressFromKeyring,
// isValidPayAddress, decodePayAddress. Settlement clients that need Heliax
// backend/indexer credentials are NOT claimed here.
let sdkPromise = null;

export function loadSdk() {
  if (!sdkPromise) {
    sdkPromise = (async () => {
      const sdk = await import("@anomaorg/anoma-app-sdk");
      await sdk.initSdk();
      return sdk;
    })();
  }
  return sdkPromise;
}

export async function createKeyringAndAddress() {
  const sdk = await loadSdk();
  const keyring = sdk.createUserKeyring();
  const payAddress = sdk.getPayAddressFromKeyring(keyring);
  return { keyring, payAddress, valid: sdk.isValidPayAddress(payAddress) };
}

export async function validatePayAddress(addr) {
  const sdk = await loadSdk();
  const valid = sdk.isValidPayAddress(addr);
  let decoded = null;
  if (valid) {
    const d = sdk.decodePayAddress(addr);
    decoded = Object.fromEntries(
      Object.entries(d).map(([k, v]) => [k, `${v?.length ?? "?"} bytes`]));
    // Round-trip through the SDK encoder proves the decoded keys are the
    // real Pay Address payload, not a display string.
    decoded.roundTrip = sdk.encodePayAddress(d) === addr ? "encode(decode(addr)) === addr" : "MISMATCH";
  }
  return { valid, decoded };
}
