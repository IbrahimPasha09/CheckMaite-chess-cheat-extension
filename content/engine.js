globalThis.CM = globalThis.CM || {};

CM.engine = (function () {
  let worker = null;
  let blobUrls = [];
  let ready = false;
  let starting = null;
  let searching = false;
  let pendingSearch = null;
  let resultCb = null;
  let infoLines = {};
  let waiters = [];
  const listeners = { status: [] };

  function emit(kind, payload) {
    const fns = listeners[kind] || [];
    for (const fn of fns) {
      try {
        fn(payload);
      } catch (e) {}
    }
  }

  function on(kind, fn) {
    if (!listeners[kind]) listeners[kind] = [];
    listeners[kind].push(fn);
  }

  function send(cmd) {
    if (worker) worker.postMessage(cmd);
  }

  function failWaiters(err) {
    const ws = waiters;
    waiters = [];
    for (const w of ws) {
      clearTimeout(w.timer);
      w.reject(err);
    }
  }

  function waitLine(test, timeoutMs) {
    const match = typeof test === "string" ? (line) => line.indexOf(test) === 0 : test;
    return new Promise((resolve, reject) => {
      const entry = {
        match,
        resolve: (line) => {
          clearTimeout(entry.timer);
          resolve(line);
        },
        reject,
        timer: setTimeout(() => {
          const i = waiters.indexOf(entry);
          if (i >= 0) waiters.splice(i, 1);
          reject(new Error("engine-timeout"));
        }, timeoutMs)
      };
      waiters.push(entry);
    });
  }

  function parseInfo(line) {
    const pvM = line.match(/\bpv (.+)$/);
    if (!pvM) return;
    const depthM = line.match(/\bdepth (\d+)/);
    const multipvM = line.match(/\bmultipv (\d+)/);
    const cpM = line.match(/\bscore cp (-?\d+)/);
    const mateM = line.match(/\bscore mate (-?\d+)/);
    const multipv = multipvM ? Number(multipvM[1]) : 1;
    const entry = {
      depth: depthM ? Number(depthM[1]) : 0,
      multipv,
      score: mateM ? { mate: Number(mateM[1]) } : cpM ? { cp: Number(cpM[1]) } : null,
      pv: pvM[1].trim().split(/\s+/)
    };
    const prev = infoLines[multipv];
    if (!prev || entry.depth >= prev.depth) infoLines[multipv] = entry;
  }

  function onBestmove(line) {
    searching = false;
    const m = line.match(/^bestmove (\S+)/);
    const snapshot = { best: m ? m[1] : null, lines: infoLines };
    infoLines = {};
    const pend = pendingSearch;
    pendingSearch = null;
    if (pend) {
      startSearch(pend);
      return;
    }
    const cb = resultCb;
    resultCb = null;
    if (cb) {
      try {
        cb(snapshot);
      } catch (e) {}
    }
  }

  function handleLine(line) {
    if (!line) return;
    if (line.indexOf("info ") === 0) parseInfo(line);
    else if (line.indexOf("bestmove ") === 0) onBestmove(line);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].match(line)) {
        const w = waiters.splice(i, 1)[0];
        clearTimeout(w.timer);
        w.resolve(line);
      }
    }
  }

  function cleanup() {
    if (worker) {
      try {
        worker.terminate();
      } catch (e) {}
      worker = null;
    }
    for (const u of blobUrls) {
      try {
        URL.revokeObjectURL(u);
      } catch (e) {}
    }
    blobUrls = [];
    ready = false;
    searching = false;
    pendingSearch = null;
    resultCb = null;
    infoLines = {};
    failWaiters(new Error("engine-reset"));
  }

  function b64ToU8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function loadEngineFiles() {
    const files = await chrome.runtime.sendMessage({ type: "getEngineFiles" });
    if (!files) throw new Error("engine-unavailable");
    if (files.error) throw new Error(files.error);
    if (files.jsUrl && files.wasmUrl) {
      try {
        const [jsRes, wasmRes] = await Promise.all([
          fetch(files.jsUrl),
          fetch(files.wasmUrl)
        ]);
        if (jsRes.ok && wasmRes.ok) {
          return {
            jsText: await jsRes.text(),
            wasmBuf: await wasmRes.arrayBuffer()
          };
        }
      } catch (e) {}
    }
    const bytes =
      files.jsB64 && files.wasmB64
        ? files
        : await chrome.runtime.sendMessage({ type: "getEngineFiles", bytes: true });
    if (!bytes) throw new Error("engine-unavailable");
    if (bytes.error) throw new Error(bytes.error);
    if (bytes.jsB64 && bytes.wasmB64) {
      return {
        jsText: new TextDecoder().decode(b64ToU8(bytes.jsB64)),
        wasmBuf: b64ToU8(bytes.wasmB64)
      };
    }
    throw new Error("files-missing");
  }

  async function spawn() {
    const { jsText, wasmBuf } = await loadEngineFiles();
    const wasmUrl = URL.createObjectURL(new Blob([wasmBuf], { type: "application/wasm" }));
    blobUrls.push(wasmUrl);
    const jsUrl = URL.createObjectURL(new Blob([jsText], { type: "text/javascript" }));
    blobUrls.push(jsUrl);
    const w = new Worker(jsUrl + "#" + encodeURIComponent(wasmUrl));
    w.onmessage = (ev) => {
      handleLine(typeof ev.data === "string" ? ev.data : "");
    };
    const onWorkerError = (e) => {
      const msg = "engine-worker-error:" + ((e && e.message) || "unknown");
      failWaiters(new Error(msg));
      if (ready) {
        cleanup();
        emit("status", { state: "error", message: "Engine crashed" });
      }
    };
    w.onerror = onWorkerError;
    w.onmessageerror = onWorkerError;
    const uciOk = waitLine("uciok", 30000);
    w.postMessage("uci");
    await uciOk;
    const readyOk = waitLine("readyok", 15000);
    w.postMessage("isready");
    await readyOk;
    worker = w;
    ready = true;
    searching = false;
    infoLines = {};
    emit("status", { state: "ready" });
  }

  async function doSpawnWithRetries() {
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        cleanup();
        await spawn();
        return;
      } catch (e) {
        lastErr = e;
        const msg = String((e && e.message) || e);
        if (msg === "not-installed" || msg === "files-missing" || msg === "engine-unavailable") break;
      }
    }
    const message = String((lastErr && lastErr.message) || lastErr || "engine-failed");
    emit("status", { state: "error", message });
    throw lastErr || new Error("engine-failed");
  }

  function ensure() {
    if (ready && worker) return Promise.resolve();
    if (starting) return starting;
    starting = doSpawnWithRetries().finally(() => {
      starting = null;
    });
    return starting;
  }

  function startSearch(req) {
    if (!ready || !worker) return;
    infoLines = {};
    resultCb = req.cb;
    send("setoption name MultiPV value " + Math.max(1, Math.min(5, req.multipv || 1)));
    send("position fen " + req.fen);
    send("go depth " + req.depth);
    searching = true;
  }

  function analyze(req) {
    if (!ready || !worker) return false;
    if (searching) {
      pendingSearch = req;
      send("stop");
      return true;
    }
    startSearch(req);
    return true;
  }

  function stop() {
    pendingSearch = null;
    resultCb = null;
    if (searching && worker) send("stop");
  }

  return {
    ensure,
    analyze,
    stop,
    on,
    shutdown: cleanup,
    isReady: () => ready && !!worker,
    isStarting: () => !!starting
  };
})();
