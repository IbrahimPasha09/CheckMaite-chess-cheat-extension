globalThis.CM = globalThis.CM || {};

CM.arrows = (function () {
  const COLORS = ["rgba(74,222,128,0.88)", "rgba(251,191,36,0.72)", "rgba(96,165,250,0.66)"];
  let svg = null;
  let moves = [];
  let listening = false;

  function onScrollResize() {
    render();
  }

  function ensureSvg() {
    if (svg && svg.isConnected) return svg;
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "cm-arrows");
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "100%");
    (document.documentElement || document.body).appendChild(svg);
    return svg;
  }

  function boardEl() {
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

  function detectFlipped(el) {
    if (!el) return false;
    if (el.classList && el.classList.contains("flipped")) return true;
    try {
      const root = el.closest && (el.closest("wc-chess-board") || el.closest("chess-board"));
      const scope = root || el;
      const wk = scope.querySelector && scope.querySelector("piece.white.king");
      if (wk && wk.style && wk.style.top) {
        const top = parseFloat(wk.style.top);
        if (!isNaN(top)) return top < 40;
      }
    } catch (e) {}
    if (typeof CM !== "undefined" && CM.flippedHint != null) return !!CM.flippedHint;
    return false;
  }

  function squareCenter(sq, flipped, rect) {
    if (!sq || sq.length < 2) return null;
    const file = sq.charCodeAt(0) - 97;
    const rank = parseInt(sq.charAt(1), 10) - 1;
    if (file < 0 || file > 7 || !(rank >= 0 && rank <= 7)) return null;
    const col = flipped ? 7 - file : file;
    const row = flipped ? rank : 7 - rank;
    const cell = rect.width / 8;
    return {
      x: rect.left + (col + 0.5) * cell,
      y: rect.top + (row + 0.5) * cell,
      cell
    };
  }

  function setListening(on) {
    if (on === listening) return;
    listening = on;
    if (on) {
      window.addEventListener("scroll", onScrollResize, { capture: true, passive: true });
      window.addEventListener("resize", onScrollResize, { passive: true });
    } else {
      window.removeEventListener("scroll", onScrollResize, { capture: true });
      window.removeEventListener("resize", onScrollResize);
    }
  }

  function render() {
    if (!svg) return;
    svg.textContent = "";
    if (!moves.length) return;
    const el = boardEl();
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 80) return;
    const flipped = detectFlipped(el);
    for (let i = 0; i < moves.length; i++) {
      const mv = moves[i];
      const a = squareCenter(mv.from, flipped, rect);
      const b = squareCenter(mv.to, flipped, rect);
      if (!a || !b) continue;
      const color = COLORS[Math.min(i, COLORS.length - 1)];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const headLen = a.cell * 0.34;
      const headW = a.cell * 0.24;
      const neckX = b.x - ux * headLen;
      const neckY = b.y - uy * headLen;
      const strokeW = Math.max(4, a.cell * 0.15);

      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(a.x));
      line.setAttribute("y1", String(a.y));
      line.setAttribute("x2", String(neckX));
      line.setAttribute("y2", String(neckY));
      line.setAttribute("stroke", color);
      line.setAttribute("stroke-width", String(strokeW));
      line.setAttribute("stroke-linecap", "round");
      svg.appendChild(line);

      const px = -uy;
      const py = ux;
      const poly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
      const p1x = b.x;
      const p1y = b.y;
      const p2x = neckX + px * headW;
      const p2y = neckY + py * headW;
      const p3x = neckX - px * headW;
      const p3y = neckY - py * headW;
      poly.setAttribute("points", p1x + "," + p1y + " " + p2x + "," + p2y + " " + p3x + "," + p3y);
      poly.setAttribute("fill", color);
      svg.appendChild(poly);

      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("cx", String(a.x));
      dot.setAttribute("cy", String(a.y));
      dot.setAttribute("r", String(a.cell * 0.13));
      dot.setAttribute("fill", color);
      svg.appendChild(dot);
    }
  }

  function show(list) {
    moves = (list || []).filter(Boolean);
    ensureSvg();
    render();
    setListening(moves.length > 0);
  }

  function clear() {
    moves = [];
    if (svg) svg.textContent = "";
    setListening(false);
  }

  return { show, clear, boardEl, detectFlipped };
})();
