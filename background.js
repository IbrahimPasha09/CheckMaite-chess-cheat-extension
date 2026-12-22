const ENGINE_FILES = {
  js: "engine/stockfish-19-lite-single.js",
  wasm: "engine/stockfish-19-lite-single.wasm"
};

const RELEASE_ASSETS = [
  {
    key: "js",
    url: "https://github.com/nmrugg/stockfish.js/releases/download/v19.0.2/stockfish-19-lite-single.js",
    sha256: "2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c",
    span: [0, 0.02]
  },
  {
    key: "wasm",
    url: "https://github.com/nmrugg/stockfish.js/releases/download/v19.0.2/stockfish-19-lite-single.wasm",
    sha256: "ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de",
    span: [0.02, 1]
  }
];

const DEFAULT_SETTINGS = {
  enabled: true,
  depth: 10,
  arrows: 1,
  color: "auto",
  showEval: true,
  autoMove: false,
  collapsed: false
};

const DEFAULT_ENGINE_STATE = {
  installed: false,
  deleted: false,
  source: null,
  version: "19.0.2-lite-single",
  installedAt: 0,
  bytes: 0
};

let installPromise = null;
let bundledCache = null;
let lastProgressAt = 0;

async function readEngineState() {
  const { engineState } = await chrome.storage.local.get("engineState");
  return { ...DEFAULT_ENGINE_STATE, ...(engineState || {}) };
}

async function readSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

async function readProgress() {
  const { engineProgress } = await chrome.storage.local.get("engineProgress");
  return engineProgress || { state: "idle", pct: 0, message: "", at: 0 };
}

async function setProgress(state, pct, message, force) {
  const now = Date.now();
  if (!force && now - lastProgressAt < 400) return;
  lastProgressAt = now;
  await chrome.storage.local.set({
    engineProgress: { state, pct: Math.round(pct * 100) / 100, message: message || "", at: now }
  });
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function bufToB64(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}

async function fetchAsset(asset) {
  const res = await fetch(asset.url, { credentials: "omit" });
  if (!res.ok) throw new Error("Download failed: HTTP " + res.status);
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  const [spanStart, spanEnd] = asset.span;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    if (total) {
      const frac = loaded / total;
      await setProgress("downloading", spanStart + (spanEnd - spanStart) * frac, "Downloading Stockfish 19 Lite…");
    }
  }
  const buf = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  const hex = await sha256Hex(buf.buffer);
  if (hex !== asset.sha256) throw new Error("Checksum mismatch for " + asset.key + " file");
  return buf.buffer;
}

async function verifyBundled(force) {
  if (bundledCache && !force) return bundledCache;
  try {
    const jsUrl = chrome.runtime.getURL(ENGINE_FILES.js);
    const wasmUrl = chrome.runtime.getURL(ENGINE_FILES.wasm);
    const [jsRes, wasmRes] = await Promise.all([fetch(jsUrl), fetch(wasmUrl)]);
    if (!jsRes.ok || !wasmRes.ok) {
      bundledCache = null;
      return null;
    }
    const [jsBuf, wasmBuf] = await Promise.all([jsRes.arrayBuffer(), wasmRes.arrayBuffer()]);
    const jsText = new TextDecoder().decode(jsBuf);
    if (!/Stockfish/i.test(jsText) || wasmBuf.byteLength < 1000000) {
      bundledCache = null;
      return null;
    }
    const magic = new Uint8Array(wasmBuf.slice(0, 4));
    if (!(magic[0] === 0 && magic[1] === 0x61 && magic[2] === 0x73 && magic[3] === 0x6d)) {
      bundledCache = null;
      return null;
    }
    bundledCache = { jsUrl, wasmUrl, bytes: jsBuf.byteLength + wasmBuf.byteLength, jsBuf, wasmBuf };
    return bundledCache;
  } catch (e) {
    bundledCache = null;
    return null;
  }
}

async function downloadRelease() {
  await setProgress("downloading", 0, "Downloading Stockfish 19 Lite…", true);
  const js = await fetchAsset(RELEASE_ASSETS[0]);
  const wasm = await fetchAsset(RELEASE_ASSETS[1]);
  await setProgress("verifying", 0.98, "Verifying download…", true);
  return { js, wasm };
}

async function runInstall(opts) {
  if (opts && opts.reinstall) {
    await chrome.storage.local.remove("downloadedEngine");
    await setProgress("installing", 0.05, "Reinstalling Stockfish…", true);
  }
  const current = await readEngineState();
  if (current.installed && !(opts && opts.reinstall)) {
    await setProgress("ready", 1, "Ready", true);
    return { ok: true, engine: current };
  }

  await setProgress("installing", 0.1, "Configuring bundled Stockfish…", true);
  const bundled = await verifyBundled(true);
  if (bundled) {
    const engineState = {
      ...DEFAULT_ENGINE_STATE,
      installed: true,
      deleted: false,
      source: "bundled",
      installedAt: Date.now(),
      bytes: bundled.bytes
    };
    await chrome.storage.local.set({ engineState });
    await setProgress("ready", 1, "Ready", true);
    return { ok: true, engine: engineState };
  }

  const files = await downloadRelease();
  const engineState = {
    ...DEFAULT_ENGINE_STATE,
    installed: true,
    deleted: false,
    source: "download",
    installedAt: Date.now(),
    bytes: files.js.byteLength + files.wasm.byteLength
  };
  await chrome.storage.local.set({ engineState, downloadedEngine: files });
  await setProgress("ready", 1, "Ready", true);
  return { ok: true, engine: engineState };
}

function installEngine(opts) {
  if (installPromise) return installPromise;
  installPromise = runInstall(opts || {})
    .catch(async (err) => {
      const message = String((err && err.message) || err);
      await setProgress("error", 0, message, true);
      return { ok: false, error: message };
    })
    .finally(() => {
      installPromise = null;
    });
  return installPromise;
}

async function deleteEngine() {
  await chrome.storage.local.remove("downloadedEngine");
  const engineState = {
    ...DEFAULT_ENGINE_STATE,
    installed: false,
    deleted: true,
    source: null,
    installedAt: 0,
    bytes: 0
  };
  await chrome.storage.local.set({ engineState });
  await setProgress("idle", 0, "Deleted", true);
  return { ok: true, engine: engineState };
}

async function getEngineFiles(opts) {
  const state = await readEngineState();
  if (!state.installed) return { error: "not-installed", deleted: !!state.deleted };
  const wantBytes = !!(opts && opts.bytes);
  if (state.source === "download") {
    const { downloadedEngine } = await chrome.storage.local.get("downloadedEngine");
    const js = downloadedEngine && downloadedEngine.js;
    const wasm = downloadedEngine && downloadedEngine.wasm;
    if (js && wasm && (js.byteLength > 0 || js.length > 0)) {
      return { mode: "download", jsB64: bufToB64(js), wasmB64: bufToB64(wasm) };
    }
  }
  const bundled = await verifyBundled(false);
  if (bundled && bundled.jsUrl && bundled.wasmUrl) {
    if (wantBytes && bundled.jsBuf && bundled.wasmBuf) {
      return { mode: "bundled", jsB64: bufToB64(bundled.jsBuf), wasmB64: bufToB64(bundled.wasmBuf) };
    }
    return { mode: "bundled", jsUrl: bundled.jsUrl, wasmUrl: bundled.wasmUrl };
  }
  return { error: "files-missing" };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      switch (msg && msg.type) {
        case "getStatus": {
          const [engine, settings, progress] = await Promise.all([
            readEngineState(),
            readSettings(),
            readProgress()
          ]);
          sendResponse({ engine, settings, progress });
          break;
        }
        case "install": {
          const result = await installEngine({ reinstall: !!msg.reinstall });
          sendResponse(result);
          break;
        }
        case "delete": {
          sendResponse(await deleteEngine());
          break;
        }
        case "getEngineFiles": {
          sendResponse(await getEngineFiles(msg));
          break;
        }
        case "saveSettings": {
          const settings = { ...(await readSettings()), ...(msg.settings || {}) };
          await chrome.storage.local.set({ settings });
          sendResponse({ ok: true, settings });
          break;
        }
        default:
          sendResponse({ error: "unknown-message" });
      }
    } catch (err) {
      sendResponse({ error: String((err && err.message) || err) });
    }
  })();
  return true;
});
