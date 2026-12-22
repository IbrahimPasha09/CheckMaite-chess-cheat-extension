globalThis.CM = globalThis.CM || {};

CM.ui = (function () {
  let els = {};
  let cb = {};
  let lastEngine = null;
  let lastProgress = null;

  function html() {
    return (
      '<div id="cm-panel">' +
      '<div class="cm-head" id="cm-head">' +
      '<span class="cm-dot" id="cm-dot"></span>' +
      '<span class="cm-title">CheckMaite</span>' +
      '<button class="cm-collapse" id="cm-collapse" type="button" title="Collapse">&#8211;</button>' +
      "</div>" +
      '<div class="cm-body" id="cm-body">' +
      '<div class="cm-engine" id="cm-engine-text">Stockfish: checking&hellip;</div>' +
      '<div class="cm-row">' +
      '<label class="cm-check"><input type="checkbox" id="cm-enabled"> Best-move arrows</label>' +
      '<label class="cm-check"><input type="checkbox" id="cm-showeval"> Eval</label>' +
      '<label class="cm-check"><input type="checkbox" id="cm-automove"> Auto Move</label>' +
      "</div>" +
      '<div class="cm-row">' +
      '<label class="cm-field">Depth <select id="cm-depth">' +
      '<option value="8">8</option><option value="10">10</option><option value="12">12</option>' +
      '<option value="14">14</option><option value="16">16</option><option value="18">18</option>' +
      "</select></label>" +
      '<label class="cm-field">Arrows <select id="cm-arrows">' +
      '<option value="1">1</option><option value="2">2</option><option value="3">3</option>' +
      "</select></label>" +
      '<label class="cm-field">Color <select id="cm-color">' +
      '<option value="auto">Auto</option><option value="w">White</option><option value="b">Black</option>' +
      "</select></label>" +
      "</div>" +
      '<div class="cm-status" id="cm-status">Starting&hellip;</div>' +
      '<div class="cm-eval" id="cm-eval"></div>' +
      "</div>" +
      "</div>"
    );
  }

  function setDot(color) {
    if (!els.dot) return;
    els.dot.className = "cm-dot" + (color ? " cm-dot-" + color : "");
  }

  function engineInfo() {
    const engine = lastEngine;
    const progress = lastProgress;
    let text = "Stockfish: ";
    let dot = "gray";
    if (progress && (progress.state === "downloading" || progress.state === "installing" || progress.state === "verifying")) {
      text += (progress.state === "downloading" ? "Downloading " : "Configuring ") + Math.round((progress.pct || 0) * 100) + "%";
      dot = "blue";
    } else if (progress && progress.state === "error") {
      text += "Error - " + (progress.message || "unknown");
      dot = "red";
    } else if (engine && engine.installed) {
      text += "Ready (Stockfish 19 Lite" + (engine.source === "download" ? ", downloaded" : ", bundled") + ")";
      dot = "green";
    } else if (engine && engine.deleted) {
      text += "Deleted";
      dot = "yellow";
    } else {
      text += "Not installed";
      dot = "gray";
    }
    return { text, dot };
  }

  function refresh() {
    const info = engineInfo();
    if (els.engineText) els.engineText.textContent = info.text;
    setDot(info.dot);
  }

  function applySettings(settings) {
    if (!settings || !els.enabled) return;
    els.enabled.checked = !!settings.enabled;
    els.showEval.checked = !!settings.showEval;
    els.autoMove.checked = !!settings.autoMove;
    els.depth.value = String(settings.depth);
    els.arrows.value = String(settings.arrows);
    els.color.value = settings.color || "auto";
    if (els.panel) els.panel.classList.toggle("cm-collapsed", !!settings.collapsed);
    if (els.collapse) els.collapse.innerHTML = settings.collapsed ? "&#43;" : "&#8211;";
  }

  function setStatus(text) {
    if (els.status) els.status.textContent = text || "";
  }

  function setEval(text) {
    if (els.eval) els.eval.textContent = text || "";
  }

  function init(settings, callbacks) {
    cb = callbacks || {};
    const host = document.createElement("div");
    host.innerHTML = html();
    const panel = host.firstChild;
    document.body.appendChild(panel);
    els = {
      panel,
      head: panel.querySelector("#cm-head"),
      dot: panel.querySelector("#cm-dot"),
      collapse: panel.querySelector("#cm-collapse"),
      body: panel.querySelector("#cm-body"),
      engineText: panel.querySelector("#cm-engine-text"),
      enabled: panel.querySelector("#cm-enabled"),
      showEval: panel.querySelector("#cm-showeval"),
      autoMove: panel.querySelector("#cm-automove"),
      depth: panel.querySelector("#cm-depth"),
      arrows: panel.querySelector("#cm-arrows"),
      color: panel.querySelector("#cm-color"),
      status: panel.querySelector("#cm-status"),
      eval: panel.querySelector("#cm-eval")
    };

    els.collapse.addEventListener("click", () => {
      const collapsed = !panel.classList.contains("cm-collapsed");
      panel.classList.toggle("cm-collapsed", collapsed);
      els.collapse.innerHTML = collapsed ? "&#43;" : "&#8211;";
      if (cb.onSaveSettings) cb.onSaveSettings({ collapsed });
    });

    els.enabled.addEventListener("change", () => {
      if (cb.onSaveSettings) cb.onSaveSettings({ enabled: els.enabled.checked });
    });
    els.showEval.addEventListener("change", () => {
      if (cb.onSaveSettings) cb.onSaveSettings({ showEval: els.showEval.checked });
    });
    els.autoMove.addEventListener("change", () => {
      if (cb.onSaveSettings) cb.onSaveSettings({ autoMove: els.autoMove.checked });
    });
    els.depth.addEventListener("change", () => {
      if (cb.onSaveSettings) cb.onSaveSettings({ depth: Number(els.depth.value) });
    });
    els.arrows.addEventListener("change", () => {
      if (cb.onSaveSettings) cb.onSaveSettings({ arrows: Number(els.arrows.value) });
    });
    els.color.addEventListener("change", () => {
      if (cb.onSaveSettings) cb.onSaveSettings({ color: els.color.value });
    });

    applySettings(settings);
    refresh();
  }

  function setEngineStatus(engine, progress) {
    if (engine) lastEngine = engine;
    if (progress) lastProgress = progress;
    refresh();
  }

  return { init, setStatus, setEval, setEngineStatus, applySettings, setDot };
})();
