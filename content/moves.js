globalThis.CM = globalThis.CM || {};

CM.moves = (function () {
  const HOST_SELECTORS = [
    "wc-simple-move-list",
    "vertical-move-list",
    "wc-chess-board",
    "chess-board",
    ".moves"
  ];
  const SAN_RE =
    /^(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]?[1-8]?x?[a-h][1-8]|O-O(?:-O)?)(?:=[QRBN])?[+#]?$/;
  const FIGURINES = {
    "\u2654": "K",
    "\u2655": "Q",
    "\u2656": "R",
    "\u2657": "B",
    "\u2658": "N",
    "\u2659": "P",
    "\u265A": "K",
    "\u265B": "Q",
    "\u265C": "R",
    "\u265D": "B",
    "\u265E": "N",
    "\u265F": "P"
  };
  const PIECE_ROLES = { king: "K", queen: "Q", rook: "R", bishop: "B", knight: "N", pawn: "P" };

  function roots() {
    const list = [document];
    for (const sel of HOST_SELECTORS) {
      let els;
      try {
        els = document.querySelectorAll(sel);
      } catch (e) {
        continue;
      }
      for (const el of els) {
        if (el.shadowRoot) list.push(el.shadowRoot);
      }
    }
    return list;
  }

  function qsa(selector) {
    const out = [];
    for (const r of roots()) {
      try {
        const found = r.querySelectorAll(selector);
        for (const el of found) out.push(el);
      } catch (e) {}
    }
    return out;
  }

  function extractText(el) {
    function walk(n) {
      if (n.nodeType === 3) return n.nodeValue || "";
      if (n.nodeType !== 1) return "";
      const cls = typeof n.className === "string" ? n.className : "";
      if (n.tagName === "TIME" || /(?:time|clock|eval|classification|timestamp|move-number)/i.test(cls)) return "";
      let inner = "";
      for (const c of n.childNodes) inner += walk(c);
      const fig = n.getAttribute ? n.getAttribute("data-figurine") : null;
      if (fig && inner.indexOf(fig) === -1) inner = fig + inner;
      if (!inner.trim() && cls.indexOf("icon-font-chess") !== -1) {
        for (const role of Object.keys(PIECE_ROLES)) {
          if (cls.indexOf(role) !== -1) return PIECE_ROLES[role];
        }
      }
      return inner;
    }
    return walk(el);
  }

  function normalizeSan(raw) {
    if (!raw) return null;
    let s = String(raw).replace(/\u00a0/g, " ").trim();
    if (!s) return null;
    if (/^(1-0|0-1|1\/2-1\/2|½-½|\u00bd-\u00bd)$/.test(s)) return null;
    s = s.replace(/[!?]+/g, "");
    s = s.replace(/^\s*\d+\s*\.+\s*/, "");
    s = s.replace(/^\s*\.{2,}\s*/, "");
    s = s.replace(/\s*e\.p\.?\s*$/i, "");
    s = s.replace(/[♔♕♖♗♘♙♚♛♜♝♞♟]/g, (c) => FIGURINES[c] || c);
    s = s.replace(/^0(-0)+/, (m) => m.replace(/0/g, "O"));
    s = s.replace(/\s+/g, "");
    s = s.trim();
    if (!s || s.length > 12) return null;
    if (!/[a-h1-8KQRBNOM]/.test(s)) return null;
    return s;
  }

  function isSanCandidate(s) {
    if (!s) return false;
    const t = normalizeSan(s);
    if (!t) return false;
    if (/^[+-]?\d+\.?\d*$/.test(t) || /^\d+$/.test(t)) return false;
    return SAN_RE.test(t);
  }

  function collectSans() {
    const rows = qsa(".main-line-row");
    if (rows.length) {
      const sans = [];
      for (const row of rows) {
        for (const cls of ["white-move", "black-move"]) {
          const node = row.querySelector(".node." + cls);
          if (!node) continue;
          if (node.closest && node.closest(".variation")) continue;
          const span = node.querySelector(".node-highlight-content") || node;
          const text = normalizeSan(extractText(span));
          if (text) sans.push(text);
        }
      }
      return sans;
    }
    const nodes = qsa(".node.main-line-ply, [data-ply]");
    if (nodes.length) {
      const sans = [];
      for (const n of nodes) {
        if (n.closest && n.closest(".variation")) continue;
        const target = n.querySelector(".node-highlight-content") || n;
        const text = normalizeSan(extractText(target));
        if (text) sans.push(text);
      }
      return sans;
    }
    const generic = qsa(".move-text-component, .move-list .move");
    if (generic.length) {
      const sans = [];
      for (const n of generic) {
        if (n.closest && n.closest(".variation")) continue;
        const text = normalizeSan(extractText(n));
        if (text) sans.push(text);
      }
      return sans;
    }
    return null;
  }

  function plyCountFast() {
    let n = qsa(".node.main-line-ply").length;
    if (n) return n;
    const rows = qsa(".main-line-row");
    let total = 0;
    for (const row of rows) total += row.querySelectorAll(".node").length;
    return total;
  }

  function replayToPosition(sans) {
    if (typeof Chess === "undefined" || !sans) return null;
    let g;
    try {
      g = new Chess();
    } catch (e) {
      return null;
    }
    const clean = [];
    for (const raw of sans) {
      const san = normalizeSan(raw);
      if (!san) continue;
      let mv = null;
      try {
        mv = g.move(san, { sloppy: true });
      } catch (e) {
        return null;
      }
      if (!mv) return null;
      clean.push(san);
    }
    return { fen: g.fen(), turn: g.turn(), plies: clean.length, sans: clean };
  }

  const observedRoots = new Set();
  let observer = null;
  let scheduled = false;
  let userCb = null;

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      ensureObservers();
      if (userCb) {
        try {
          userCb();
        } catch (e) {}
      }
    }, 90);
  }

  function ensureObservers() {
    if (!observer) return;
    for (const sel of HOST_SELECTORS) {
      let els;
      try {
        els = document.querySelectorAll(sel);
      } catch (e) {
        continue;
      }
      for (const el of els) {
        if (el.shadowRoot && !observedRoots.has(el.shadowRoot)) {
          observedRoots.add(el.shadowRoot);
          observer.observe(el.shadowRoot, { childList: true, subtree: true });
        }
      }
    }
  }

  function isMoveListMutation(target) {
    let el = target && target.nodeType === 1 ? target : target && target.parentElement;
    while (el) {
      if (el.nodeType === 1) {
        const id = el.id || "";
        const cls = typeof el.className === "string" ? el.className : "";
        if (
          id.indexOf("board-layout") !== -1 ||
          cls.indexOf("move-list") !== -1 ||
          cls.indexOf("moveList") !== -1 ||
          cls.indexOf("main-line") !== -1 ||
          cls.indexOf("play-controller") !== -1 ||
          cls.indexOf("moves") !== -1 ||
          (el.hasAttribute &&
            (el.hasAttribute("data-move-list-scroll-container") ||
              el.hasAttribute("data-live-move"))) ||
          (el.tagName && el.tagName.toLowerCase().indexOf("move-list") !== -1)
        ) {
          return true;
        }
      }
      el = el.parentElement || (el.parentNode && el.parentNode.nodeType === 11 ? null : null);
      if (el && el.parentNode && el.parentNode.nodeType === 11) el = el.parentNode.host || null;
    }
    return false;
  }

  function observe(cb) {
    userCb = cb;
    if (!observer && typeof MutationObserver !== "undefined") {
      observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (isMoveListMutation(m.target)) {
            schedule();
            return;
          }
        }
      });
      const docRoot = document.documentElement || document.body;
      if (docRoot) observer.observe(docRoot, { childList: true, subtree: true });
      ensureObservers();
    }
  }

  return {
    collectSans,
    plyCountFast,
    replayToPosition,
    normalizeSan,
    observe
  };
})();
