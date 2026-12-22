(() => {
  const SOURCE = "checkmaite";
  let lastSig = "";
  const site = "chesscom";

  function findBoard() {
    const sel = "wc-chess-board, chess-board";
    let els = [];
    try {
      els = Array.prototype.slice.call(document.querySelectorAll(sel));
    } catch (e) {}
    if (!els.length) {
      let examined = 0;
      const roots = [document];
      while (roots.length && examined < 400) {
        const root = roots.pop();
        let found;
        try {
          found = root.querySelectorAll(sel);
        } catch (e) {
          continue;
        }
        for (let i = 0; i < found.length; i++) els.push(found[i]);
        if (els.length) break;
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
    }
    let best = null;
    let bestArea = 0;
    for (let i = 0; i < els.length; i++) {
      const r = els[i].getBoundingClientRect();
      if (r.width < 80 || r.height < 80) continue;
      const a = r.width * r.height;
      if (a > bestArea) {
        bestArea = a;
        best = els[i];
      }
    }
    return best;
  }

  function read() {
    const board = findBoard();
    if (!board) return null;
    let fen = null;
    try {
      const g = board.game;
      if (g && typeof g.getFEN === "function") fen = String(g.getFEN());
    } catch (e) {}
    const flipped = board.classList.contains("flipped");
    const gameOver = !!document.querySelector(".game-over-message-component");
    return {
      site,
      fen,
      fenLive: true,
      flipped,
      gameOver,
      myColor: null,
      plies: null
    };
  }

  setInterval(() => {
    let sig = "none";
    try {
      const s = read();
      sig = s ? JSON.stringify(s) : "none";
      if (sig === lastSig) return;
      lastSig = sig;
      window.postMessage({ source: SOURCE, type: "state", state: s }, "*");
    } catch (e) {
      lastSig = "";
    }
  }, 250);
})();
