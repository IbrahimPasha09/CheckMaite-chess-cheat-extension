globalThis.CM = globalThis.CM || {};

CM.app = (function () {
  const engine = CM.engine;
  const moves = CM.moves;
  const arrows = CM.arrows;
  const ui = CM.ui;

  const st = {
    settings: null,
    engineState: null,
    progress: null,
    pageState: null,
    boardPresent: false,
    myColor: null,
    turn: null,
    fen: null,
    flipped: false,
    gameOver: false,
    plies: 0,
    lastPlies: 0,
    lastAnalyzedKey: null,
    warmTried: false,
    lastResult: null,
    lastResultFen: null,
    autoMovedFen: null,
    autoFailedFen: null,
    autoBusy: false
  };

  let autoTimer = null;

  function send(msg) {
    return chrome.runtime.sendMessage(msg).catch(() => null);
  }

  const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const BOARD_SEL = "wc-chess-board, chess-board";

  function findBoardNode() {
    try {
      const direct = document.querySelector(BOARD_SEL);
      if (direct) return direct;
    } catch (e) {}
    let examined = 0;
    const roots = [document];
    while (roots.length && examined < 400) {
      const root = roots.pop();
      let found;
      try {
        found = root.querySelectorAll(BOARD_SEL);
      } catch (e) {
        continue;
      }
      if (found && found.length) return found[0];
      let all;
      try {
        all = root.getElementsByTagName("*");
      } catch (e) {
        continue;
      }
      for (let i = 0; i < all.length && examined < 400; i++) {
        examined++;
        const n = all[i];
        if (n.shadowRoot && n.tagName && n.tagName.indexOf("-") !== -1) roots.push(n.shadowRoot);
      }
    }
    return null;
  }

  function gamePagePresent() {
    return !!(
      findBoardNode() ||
      document.getElementById("board-layout-player-top") ||
      document.getElementById("board-layout-player-bottom") ||
      document.querySelector("wc-simple-move-list, .play-controller-moveList, vertical-move-list, .moves")
    );
  }

  function domFlipped() {
    const el = arrows.boardEl();
    if (!el) return false;
    if (el.classList && el.classList.contains("flipped")) return true;
    const prev = CM.flippedHint;
    CM.flippedHint = null;
    let f = false;
    try {
      f = arrows.detectFlipped(el);
    } catch (e) {}
    CM.flippedHint = prev;
    return !!f;
  }

  function detectColor(ps) {
    if (st.settings && st.settings.color && st.settings.color !== "auto") return st.settings.color;
    if (ps && (ps.myColor === "w" || ps.myColor === "b")) return ps.myColor;
    return st.flipped ? "b" : "w";
  }

  function uciToMove(uci) {
    if (!uci || !/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(uci)) return null;
    const s = uci.toLowerCase();
    return { from: s.slice(0, 2), to: s.slice(2, 4) };
  }

  function uciToSan(uci, fen) {
    if (!uci) return "";
    try {
      const g = new Chess(fen);
      const from = uci.slice(0, 2);
      const to = uci.slice(2, 4);
      let m = null;
      try {
        m = g.move({ from, to });
      } catch (e) {}
      if (!m && uci.length >= 5) {
        try {
          m = g.move({ from, to, promotion: uci.charAt(4) });
        } catch (e) {}
      }
      if (!m && uci.length === 4) {
        try {
          m = g.move({ from, to, promotion: "q" });
        } catch (e) {}
      }
      return m ? m.san : uci;
    } catch (e) {
      return uci;
    }
  }

  function formatScore(score) {
    if (!score) return "";
    if (typeof score.mate === "number") {
      let m = score.mate;
      if (st.myColor === "b") m = -m;
      return (m > 0 ? "M" : "-M") + Math.abs(m);
    }
    if (typeof score.cp === "number") {
      let cp = score.cp;
      if (st.myColor === "b") cp = -cp;
      const v = cp / 100;
      return (v > 0 ? "+" : "") + v.toFixed(2);
    }
    return "";
  }

  function handleResult(result, fen) {
    if (!result || !result.best) {
      setStatusSafe("No move found for this position");
      return;
    }
    const best = result.best;
    const list = [];
    const first = uciToMove(best);
    if (first) list.push(first);
    const arrowCount = st.settings ? st.settings.arrows : 1;
    const lines = result.lines || {};
    for (let i = 2; i <= arrowCount; i++) {
      const ln = lines[i];
      if (ln && ln.pv && ln.pv.length) {
        const mv = uciToMove(ln.pv[0]);
        if (mv && (!first || mv.from !== first.from || mv.to !== first.to)) list.push(mv);
      }
    }
    arrows.show(list);
    const pv1 = lines[1] || null;
    const san = uciToSan(best, fen);
    st.lastResult = result;
    st.lastResultFen = fen;
    if (st.settings && st.settings.enabled) {
      if (st.settings.showEval && pv1) {
        const scoreStr = formatScore(pv1.score);
        const parts = [san];
        if (scoreStr) parts.push(scoreStr);
        parts.push("depth " + pv1.depth);
        ui.setEval(parts.join("  "));
      } else {
        ui.setEval(san ? "Best: " + san : "");
      }
      ui.setStatus("Your turn - best move shown");
    } else {
      arrows.clear();
      ui.setEval(san ? "Best: " + san : "");
    }
    if (st.settings && st.settings.autoMove) maybeAutoMove(best, fen);
  }

  function maybeAutoMove(uci, fen) {
    if (!st.settings || !st.settings.autoMove) return;
    if (!st.myColor || st.turn !== st.myColor || st.gameOver) return;
    if (fen !== st.fen || st.autoBusy) return;
    if (st.autoMovedFen === fen || st.autoFailedFen === fen) return;
    const mv = uciToMove(uci);
    if (!mv) return;
    st.autoMovedFen = fen;
    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      autoTimer = null;
      fireAutoMove(mv, uci, fen);
    }, 450 + Math.floor(Math.random() * 400));
  }

  async function fireAutoMove(mv, uci, fen) {
    if (!st.settings || !st.settings.autoMove) {
      st.autoMovedFen = null;
      return;
    }
    if (st.autoBusy) return;
    if (st.fen !== fen || st.gameOver || !(st.myColor && st.turn === st.myColor)) {
      st.autoMovedFen = null;
      return;
    }
    st.autoBusy = true;
    const san = uciToSan(uci, fen);
    setStatusSafe("Auto move: " + san + "...");
    let ok = false;
    try {
      ok = await CM.automove.play(mv.from, mv.to, {
        promotion: uci.length >= 5 ? uci.charAt(4) : null,
        flipped: st.flipped,
        changed: () => st.fen !== fen
      });
    } catch (e) {
      ok = false;
    }
    st.autoBusy = false;
    if (!st.settings || !st.settings.autoMove) return;
    if (ok) {
      setStatusSafe("Auto move played: " + san);
    } else if (st.fen === fen) {
      st.autoFailedFen = fen;
      st.autoMovedFen = null;
      setStatusSafe("Auto move failed - play manually");
    }
  }

  function setStatusSafe(text) {
    ui.setStatus(text);
  }

  async function runAnalysis() {
    const fen = st.fen;
    const depth = st.settings.depth;
    const multipv = st.settings.arrows;
    try {
      if (!engine.isReady()) {
        await engine.ensure();
        if (st.fen !== fen || st.gameOver) return;
        if (!(st.myColor && st.turn === st.myColor)) return;
        if (!st.settings || (!st.settings.enabled && !st.settings.autoMove)) return;
      }
    } catch (e) {
      st.lastAnalyzedKey = null;
      const msg = String((e && e.message) || e);
      if (msg === "not-installed") {
        ui.setStatus("Stockfish not installed");
      } else if (msg === "files-missing") {
        ui.setStatus("Engine files missing - reload the extension");
      } else {
        ui.setStatus("Engine error: " + String(msg).slice(0, 140));
        ui.setDot("red");
      }
      return;
    }
    const ok = engine.analyze({
      fen,
      depth,
      multipv,
      cb: (result) => {
        if (st.fen !== fen || st.gameOver) return;
        if (!(st.myColor && st.turn === st.myColor)) return;
        if (!st.settings || (!st.settings.enabled && !st.settings.autoMove)) return;
        handleResult(result, fen);
      }
    });
    if (!ok) st.lastAnalyzedKey = null;
  }

  function maybeAnalyze() {
    if (!st.settings || (!st.settings.enabled && !st.settings.autoMove)) return;
    if (!st.fen || st.gameOver) return;
    if (document.hidden) return;
    if (!(st.myColor && st.turn === st.myColor)) return;
    const key = st.fen + "|" + st.settings.depth + "|" + st.settings.arrows;
    if (key === st.lastAnalyzedKey) return;
    st.lastAnalyzedKey = key;
    runAnalysis();
  }

  function maybeWarm() {
    if (!st.boardPresent || !st.settings || (!st.settings.enabled && !st.settings.autoMove)) return;
    if (!st.engineState || !st.engineState.installed) return;
    if (engine.isReady() || engine.isStarting() || st.warmTried) return;
    st.warmTried = true;
    engine.ensure().catch(() => {});
  }

  function recompute() {
    const ps = st.pageState;
    st.boardPresent = gamePagePresent();

    if (!st.boardPresent) {
      st.fen = null;
      st.gameOver = false;
      st.myColor = null;
      st.turn = null;
      st.flipped = false;
      CM.flippedHint = null;
      st.lastAnalyzedKey = null;
      st.warmTried = false;
      st.lastResult = null;
      st.lastResultFen = null;
      st.autoMovedFen = null;
      st.autoFailedFen = null;
      if (autoTimer) {
        clearTimeout(autoTimer);
        autoTimer = null;
      }
      arrows.clear();
      engine.stop();
      setStatusSafe("Open a game to start");
      ui.setEval("");
      return;
    }

    maybeWarm();

    st.flipped = domFlipped() || !!(ps && ps.flipped);
    CM.flippedHint = st.flipped;
    st.myColor = detectColor(ps);

    let fen = ps && ps.fen ? String(ps.fen) : null;
    if (!fen) {
      const sans = moves.collectSans();
      if (sans && sans.length) {
        const rep = moves.replayToPosition(sans);
        if (rep) fen = rep.fen;
      } else if (moves.plyCountFast() === 0) {
        fen = START_FEN;
      }
    }
    st.gameOver = !!(
      (ps && ps.gameOver) ||
      document.querySelector(".game-over-message-component")
    );
    st.turn = fen ? fen.split(" ")[1] : moves.plyCountFast() % 2 === 0 ? "w" : "b";

    const changed = fen !== st.fen;
    if (changed) {
      arrows.clear();
      st.lastAnalyzedKey = null;
      st.lastResult = null;
      st.lastResultFen = null;
      st.autoMovedFen = null;
      st.autoFailedFen = null;
    }
    st.fen = fen;

    if (st.gameOver) {
      arrows.clear();
      engine.stop();
      st.lastAnalyzedKey = null;
      setStatusSafe("Game over");
      ui.setEval("");
      return;
    }

    if (!st.fen) {
      arrows.clear();
      engine.stop();
      st.lastAnalyzedKey = null;
      setStatusSafe("Reading position...");
      ui.setEval("");
      return;
    }

    const myTurn = st.turn === st.myColor;
    if (!myTurn) {
      engine.stop();
      arrows.clear();
      setStatusSafe("Opponent's turn - waiting...");
      ui.setEval("");
      return;
    }

    const holdStatus =
      st.autoBusy || !!autoTimer || st.autoMovedFen === st.fen || st.autoFailedFen === st.fen;
    if (!holdStatus) {
      if (!st.settings || (!st.settings.enabled && !st.settings.autoMove))
        setStatusSafe("Disabled - enable in the menu");
      else if (st.lastResultFen === st.fen) ui.setStatus("Your turn - best move shown");
      else ui.setStatus("Your turn");
    }
    maybeAnalyze();
  }

  function onMovesMutated() {
    let plies = st.pageState && st.pageState.plies != null ? st.pageState.plies : moves.plyCountFast();
    if (plies > st.lastPlies && st.lastPlies > 0) {
      arrows.clear();
      st.lastAnalyzedKey = null;
    }
    st.plies = plies;
    st.lastPlies = plies;
    recompute();
  }

  function onPageMessage(ev) {
    if (ev.source !== window || !ev.data || ev.data.source !== "checkmaite") return;
    if (ev.data.type !== "state") return;
    st.pageState = ev.data.state || null;
    let plies = st.pageState && st.pageState.plies != null ? st.pageState.plies : moves.plyCountFast();
    if (plies > st.lastPlies && st.lastPlies > 0) {
      arrows.clear();
      st.lastAnalyzedKey = null;
    }
    st.plies = plies;
    st.lastPlies = plies;
    recompute();
  }

  function onSettingsChanged() {
    ui.applySettings(st.settings);
    const anyOn = st.settings.enabled || st.settings.autoMove;
    if (!anyOn) {
      if (autoTimer) {
        clearTimeout(autoTimer);
        autoTimer = null;
      }
      st.autoMovedFen = null;
      arrows.clear();
      engine.stop();
      st.lastAnalyzedKey = null;
      if (st.boardPresent && !st.gameOver) setStatusSafe("Disabled - enable in the menu");
      return;
    }
    recompute();
    if (st.settings.autoMove && st.lastResult && st.lastResultFen && st.lastResultFen === st.fen) {
      maybeAutoMove(st.lastResult.best, st.lastResultFen);
    }
  }

  function wireStorage() {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.settings) {
        st.settings = Object.assign({}, st.settings, changes.settings.newValue || {});
        onSettingsChanged();
      }
      if (changes.engineState) {
        st.engineState = Object.assign({}, st.engineState, changes.engineState.newValue || {});
        ui.setEngineStatus(st.engineState, st.progress);
        st.warmTried = false;
        if (st.engineState.installed) recompute();
      }
      if (changes.engineProgress) {
        st.progress = changes.engineProgress.newValue || st.progress;
        ui.setEngineStatus(st.engineState, st.progress);
        if (st.progress && st.progress.state === "ready") {
          st.warmTried = false;
          recompute();
        }
      }
    });
  }

  async function init() {
    const res = await send({ type: "getStatus" });
    if (!res) {
      ui.init(null, {});
      setStatusSafe("Extension error - reload the page");
      return;
    }
    st.settings = res.settings;
    st.engineState = res.engine;
    st.progress = res.progress;

    ui.init(st.settings, {
      onSaveSettings: (partial) => {
        send({ type: "saveSettings", settings: partial });
        st.settings = Object.assign({}, st.settings, partial);
        onSettingsChanged();
      }
    });
    ui.setEngineStatus(st.engineState, st.progress);

    wireStorage();
    moves.observe(onMovesMutated);
    window.addEventListener("message", onPageMessage);

    setInterval(() => {
      try {
        recompute();
      } catch (e) {}
    }, 1000);

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        engine.stop();
      } else {
        st.lastAnalyzedKey = null;
        recompute();
      }
    });

    window.addEventListener("pagehide", () => {
      engine.shutdown();
    });

    if (!st.engineState.installed) {
      setStatusSafe("First run - configuring Stockfish...");
      const inst = await send({ type: "install" });
      if (inst && inst.engine) st.engineState = inst.engine;
      ui.setEngineStatus(st.engineState, st.progress);
    }

    recompute();
  }

  init();

  return st;
})();
