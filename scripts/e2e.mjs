// E2E: serve dist/ locally, drive headless Chromium via CDP (no extra deps).
// Exercises Sample B/A/E, keyring, receipt verify+tamper, sandbox payload.
// Exits non-zero on any page error or failed expectation.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".wasm": "application/wasm", ".png": "image/png", ".json": "application/json",
  ".gz": "application/gzip" };
const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p === "/") p = "/index.html";
    const file = join("dist", normalize(p));
    const buf = await readFile(file);
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(buf);
  } catch { res.writeHead(404); res.end("not found"); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const chromeBin = process.env.CHROME_BIN ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell`;
const chrome = spawn(chromeBin, ["--headless", "--disable-gpu", "--no-sandbox",
  "--remote-debugging-port=0", "about:blank"], { stdio: ["ignore", "pipe", "pipe"] });
const wsUrl = await new Promise((resolve, reject) => {
  let buf = "";
  chrome.stderr.on("data", (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) resolve(m[1]);
  });
  setTimeout(() => reject(new Error("chrome devtools timeout: " + buf)), 15000);
});

const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
const pageErrors = [];
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === "Runtime.exceptionThrown") {
    pageErrors.push(msg.params.exceptionDetails?.exception?.description || "exception");
  }
  if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
    pageErrors.push(msg.params.entry.text);
  }
});
const send = (method, params = {}, sessionId) => new Promise((resolve) => {
  const id = ++seq;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});

const { result: { targetId } } = await send("Target.createTarget", { url: "about:blank" });
const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
const S = (m, p) => send(m, p, sessionId);
await S("Page.enable"); await S("Runtime.enable"); await S("Log.enable");
await S("Page.navigate", { url: `http://127.0.0.1:${port}/` });
await new Promise((r) => setTimeout(r, 1500));

async function evalJs(expression) {
  const msg = await S("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (msg.result?.exceptionDetails) {
    throw new Error("eval failed: " + JSON.stringify(msg.result.exceptionDetails).slice(0, 400));
  }
  return msg.result?.result?.value;
}
async function waitFor(expr, label, timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await evalJs(expr)) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("timeout waiting for " + label);
}
const results = [];
const check = (label, ok, detail = "") => {
  results.push(`${label}: ${ok ? "ok" : "FAIL"} ${detail}`);
  if (!ok) process.exitCode = 1;
};

const overlayInfo = () => evalJs(`[...document.querySelectorAll('#overlay .box')]
  .map(b => b.dataset.label + ':' + b.className.replace('box ', '')).join(',')`);
// Sample B -> STOP, leaked values boxed on the screenshot
await evalJs(`document.querySelector('[data-sample="sample-leaky-note"]').click()`);
await waitFor(`document.getElementById('verdict').textContent === 'STOP'`, "sample B STOP");
check("sample B verdict", true, `score=${await evalJs(`document.getElementById('score').textContent`)}`);
const boxesB = await overlayInfo();
check("sample B overlay boxes >= 2", boxesB.split(",").filter(Boolean).length >= 2, boxesB);
// Sample E (messy chat) -> CAUTION, never GO
await evalJs(`document.querySelector('[data-sample="sample-chat-share"]').click()`);
await waitFor(`document.getElementById('verdict').textContent === 'CAUTION'`, "sample E CAUTION");
check("sample E verdict", true, `score=${await evalJs(`document.getElementById('score').textContent`)}`);
check("sample E overlay recorded", true, `boxes=[${await overlayInfo()}]`);
// Samples C/D/F overlay counts (recorded; verdicts asserted where stable)
for (const [sample, verdict] of [["sample-public-address", "STOP"],
    ["sample-bscscan-like", "STOP"], ["sample-wallet-confirm", "CAUTION"]]) {
  await evalJs(`document.querySelector('[data-sample="${sample}"]').click()`);
  await waitFor(`document.getElementById('verdict').textContent === '${verdict}'`, `${sample} ${verdict}`);
  check(`${sample} verdict+overlay`, true,
    `score=${await evalJs(`document.getElementById('score').textContent`)} boxes=[${await overlayInfo()}]`);
}
// Sample A -> GO, amount auto-fills receipt, zero overlay boxes on clean screen
await evalJs(`document.querySelector('[data-sample="sample-clean"]').click()`);
await waitFor(`document.getElementById('verdict').textContent === 'GO'`, "sample A GO");
check("sample A verdict", true);
check("sample A overlay boxes == 0", (await overlayInfo()) === "", await overlayInfo());
// Keyring
await evalJs(`document.getElementById('make-keyring').click()`);
await waitFor(`document.getElementById('pay-address').textContent.length === 184`, "pay address");
check("keyring pay address", true, await evalJs(`document.getElementById('sdk-status').textContent`));
// Receipt + verify + tamper
await evalJs(`document.getElementById('make-receipt').click()`);
await waitFor(`!document.getElementById('receipt-out').hidden`, "receipt");
await evalJs(`document.getElementById('verify-receipt').click()`);
await waitFor(`document.getElementById('verify-status').textContent.startsWith('Verified')`, "verify");
check("receipt verify", true);
await evalJs(`document.getElementById('tamper-receipt').click()`);
await waitFor(`document.getElementById('verify-status').textContent.startsWith('Tamper caught')`, "tamper");
check("receipt tamper caught", true);
// Sandbox payload
await evalJs(`document.getElementById('build-payload').click()`);
await waitFor(`document.getElementById('payload-status').textContent.includes('Sandbox payload built')`, "payload", 60000);
check("sandbox payload", true, await evalJs(`document.getElementById('payload-status').textContent`));

check("zero page errors", pageErrors.length === 0, pageErrors.join(" | "));
console.log(results.join("\n"));
ws.close(); chrome.kill(); server.close();
