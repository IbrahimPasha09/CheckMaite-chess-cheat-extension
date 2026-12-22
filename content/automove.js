globalThis.CM = globalThis.CM || {};

CM.automove = (function () {
  function findBoard() {
    if (CM.arrows && typeof CM.arrows.boardEl === "function") {
      const shared = CM.arrows.boardEl();
      if (shared) return shared;
    }
    const els = document.querySelectorAll("wc-chess-board, chess-board");
    let best = null;
    let bestArea = 0;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width < 80 || r.height < 80) continue;
      const a = r.width * r.height;
      if (a > bestArea) {
        bestArea = a;
        best = el;
      }
    }
    return best;
  }

  function isFlipped(board) {
    if (CM.arrows && typeof CM.arrows.detectFlipped === "function") {
      return CM.arrows.detectFlipped(board);
    }
    return !!(board && board.classList && board.classList.contains("flipped"));
  }

  function centerOf(sq, flipped, rect) {
    if (!sq || sq.length < 2) return null;
    const file = sq.charCodeAt(0) - 97;
    const rank = parseInt(sq.charAt(1), 10) - 1;
    if (file < 0 || file > 7 || !(rank >= 0 && rank <= 7)) return null;
    const col = flipped ? 7 - file : file;
    const row = flipped ? rank : 7 - rank;
    const cell = rect.width / 8;
    return {
      x: rect.left + (col + 0.5) * cell,
      y: rect.top + (row + 0.5) * cell
    };
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function mk(type, x, y, dragging) {
    const base = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y,
      button: 0,
      buttons: dragging ? 1 : 0
    };
    if (type.indexOf("pointer") === 0) {
      try {
        return new PointerEvent(type, Object.assign(base, {
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          width: 1,
          height: 1
        }));
      } catch (e) {}
    }
    return new MouseEvent(type, base);
  }

  function isPanel(el) {
    return !!(el && el.closest && el.closest("#cm-panel"));
  }

  function hitAt(x, y, board) {
    let el = null;
    try {
      el = document.elementFromPoint(x, y);
    } catch (e) {}
    if (el && el !== document.documentElement && el !== document.body && !isPanel(el)) return el;
    return board;
  }

  function fire(el, types, x, y, dragging) {
    for (const t of types) el.dispatchEvent(mk(t, x, y, dragging));
  }

  function dragMove(a, b, board) {
    const elA = hitAt(a.x, a.y, board);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    fire(elA, ["pointerdown", "mousedown"], a.x, a.y, false);
    fire(elA, ["pointermove", "mousemove"], mx, my, true);
    fire(elA, ["pointermove", "mousemove"], b.x, b.y, true);
    const elB = hitAt(b.x, b.y, board);
    if (elB !== elA) fire(elB, ["pointermove", "mousemove"], b.x, b.y, true);
    fire(elB, ["pointerup", "mouseup"], b.x, b.y, false);
  }

  function clickAt(x, y, board) {
    const el = hitAt(x, y, board);
    fire(el, ["pointerdown", "mousedown"], x, y, false);
    fire(el, ["pointerup", "mouseup"], x, y, false);
    fire(el, ["click"], x, y, false);
  }

  function clickEl(el) {
    if (!visible(el)) return false;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    fire(el, ["pointerdown", "mousedown"], x, y, false);
    fire(el, ["pointerup", "mouseup"], x, y, false);
    fire(el, ["click"], x, y, false);
    return true;
  }

  function pieceName(p) {
    if (p === "r") return "rook";
    if (p === "b") return "bishop";
    if (p === "n") return "knight";
    return "queen";
  }

  function pieceLetter(p) {
    const s = String(p || "q").toLowerCase();
    return "qrnb".indexOf(s) !== -1 ? s : "q";
  }

  function collectPromotionRoots() {
    const sel =
      '[class*="promotion" i], [class*="promote" i], [data-test-element*="promotion" i], ' +
      '[data-testid*="promotion" i], wc-promotion-dialog, .promotion-dialog, ' +
      '[class*="promotion-dialog" i], [class*="promotion-choice" i], [class*="promote-dialog" i]';
    const roots = [];
    try {
      const found = document.querySelectorAll(sel);
      for (let i = 0; i < found.length; i++) {
        if (visible(found[i])) roots.push(found[i]);
      }
    } catch (e) {}
    if (roots.length) return roots;
    let examined = 0;
    const queue = [document];
    while (queue.length && examined < 400 && roots.length < 8) {
      const root = queue.pop();
      let hits;
      try {
        hits = root.querySelectorAll(sel);
      } catch (e) {
        continue;
      }
      for (let i = 0; i < hits.length && roots.length < 8; i++) {
        if (visible(hits[i])) roots.push(hits[i]);
      }
      let all;
      try {
        all = root.getElementsByTagName("*");
      } catch (e) {
        continue;
      }
      for (let i = 0; i < all.length && examined < 400; i++) {
        examined++;
        const n = all[i];
        if (n.shadowRoot && n.tagName && n.tagName.indexOf("-") !== -1) queue.push(n.shadowRoot);
      }
    }
    return roots;
  }

  function findPieceIn(root, letter) {
    const name = pieceName(letter);
    try {
      const sels = [
        '[data-piece="' + letter + '" i]',
        '[data-promotion="' + letter + '" i]',
        '[data-promote="' + letter + '" i]',
        '[class~="' + letter + '"]',
        '[class*="' + name + '" i]',
        'img[alt*="' + name + '" i]',
        'img[aria-label*="' + name + '" i]',
        '[aria-label*="' + name + '" i]',
        '[title*="' + name + '" i]'
      ];
      for (let i = 0; i < sels.length; i++) {
        let el;
        try {
          el = root.querySelector(sels[i]);
        } catch (e) {
          continue;
        }
        if (el && visible(el)) return el;
      }
    } catch (e) {}
    return null;
  }

  function clickPromotionPiece(promo) {
    const want = pieceLetter(promo);
    const roots = collectPromotionRoots();
    for (let i = 0; i < roots.length; i++) {
      const root = roots[i];
      const exact = findPieceIn(root, want);
      if (exact && clickEl(exact)) return true;
    }
    if (want !== "q") {
      for (let i = 0; i < roots.length; i++) {
        const q = findPieceIn(roots[i], "q");
        if (q && clickEl(q)) return true;
      }
    }
    for (let i = 0; i < roots.length; i++) {
      const root = roots[i];
      let el = null;
      try {
        el =
          root.querySelector("piece") ||
          root.querySelector('[class*="piece" i]') ||
          root.querySelector("button") ||
          root.querySelector('[role="button"]');
      } catch (e) {}
      if (el && visible(el) && clickEl(el)) return true;
    }
    return false;
  }

  async function waitChange(changed, timeout) {
    const step = 60;
    let waited = 0;
    while (waited < timeout) {
      await sleep(step);
      waited += step;
      try {
        if (changed && changed()) return true;
      } catch (e) {}
    }
    try {
      return !!(changed && changed());
    } catch (e) {
      return false;
    }
  }

  async function play(from, to, opts) {
    opts = opts || {};
    const board = findBoard();
    if (!board) return false;
    const rect = board.getBoundingClientRect();
    const flipped = opts.flipped != null ? !!opts.flipped : isFlipped(board);
    const a = centerOf(from, flipped, rect);
    const b = centerOf(to, flipped, rect);
    if (!a || !b) return false;
    const changed = opts.changed || null;
    if (!changed) return false;

    dragMove(a, b, board);
    if (await waitChange(changed, 700)) return true;

    if (clickPromotionPiece(opts.promotion)) {
      if (await waitChange(changed, 700)) return true;
    }

    await sleep(120);
    clickAt(a.x, a.y, board);
    await sleep(80);
    clickAt(b.x, b.y, board);
    if (await waitChange(changed, 700)) return true;

    if (clickPromotionPiece(opts.promotion)) {
      if (await waitChange(changed, 700)) return true;
    }

    return false;
  }

  return { play, centerOf, findBoard, pieceName, pieceLetter };
})();
