import { getJson, predictParams, fmtCd, parseStudioParams, writeStudioHash } from "./api.js";
import { makeRenderer, buildSchematic } from "./car3d.js";

const plotlyReady = import("plotly.js-dist-min");

let schema, cloud, viz, presets, state, view, timer, world, pcaMode = "cd";

function featOptions(selected) {
  return schema.features.map((f) =>
    `<option value="${f.name}" ${f.name === selected ? "selected" : ""}>${f.label}</option>`
  ).join("");
}

function plotTheme() {
  return {
    paper_bgcolor: "#1a1f2b", plot_bgcolor: "#1a1f2b",
    font: { color: "#e7e3d8", size: 11 },
    margin: { t: 28, r: 16, b: 40, l: 48 },
    legend: { orientation: "h" },
    xaxis: { gridcolor: "#343b50", color: "#9aa3b8" },
    yaxis: { gridcolor: "#343b50", color: "#9aa3b8" },
  };
}

function valuesFromDefaults() {
  const o = {};
  for (const f of schema.features) o[f.name] = schema.defaults[f.name];
  return o;
}

function applyIncomingHash() {
  const qs = parseStudioParams();
  let used = false;
  for (const f of schema.features) {
    if (!qs.has(f.name)) continue;
    const v = Number(qs.get(f.name));
    if (!Number.isFinite(v)) continue;
    state[f.name] = Math.min(f.max, Math.max(f.min, v));
    used = true;
  }
  return used;
}

function slidersHtml() {
  const groups = {};
  for (const f of schema.features) {
    (groups[f.group] ||= []).push(f);
  }
  return Object.entries(groups).map(([g, feats]) => `
    <details class="group" open>
      <summary>${g}</summary>
      ${feats.map((f) => `
        <div class="slider">
          <label><span>${f.label}</span><span class="mono" data-val="${f.name}">${Number(state[f.name]).toFixed(2)}</span></label>
          <input type="range" min="${f.min}" max="${f.max}" step="${(f.max - f.min) / 400}"
                 value="${state[f.name]}" data-param="${f.name}" />
        </div>`).join("")}
    </details>`).join("");
}

function histHtml(predCd) {
  const h = schema.cd_hist;
  if (!h) return "";
  const maxC = Math.max(...h.counts, 1);
  const lo = h.edges[0], hi = h.edges[h.edges.length - 1];
  const span = hi - lo || 1;
  const marker = predCd == null ? "" : `left:${((predCd - lo) / span) * 100}%`;
  const bars = h.counts.map((c) =>
    `<i style="height:${Math.max(6, (c / maxC) * 100)}%"></i>`).join("");
  return `<div class="hist" title="Dataset Cd distribution">${bars}<b style="${marker}"></b></div>`;
}

function setBusy(on) {
  view.querySelector(".hero")?.classList.toggle("busy", on);
}

function paintSliders() {
  view.querySelectorAll("input[data-param]").forEach((inp) => {
    inp.value = state[inp.dataset.param];
    const lab = view.querySelector(`[data-val="${inp.dataset.param}"]`);
    if (lab) lab.textContent = Number(inp.value).toFixed(2);
  });
}

function drawPca(Plotly, pred) {
  const el = view.querySelector("#pca");
  if (!el) return;
  const color = pcaMode === "disagree"
    ? cloud.map((c) => c.disagree ?? 0)
    : cloud.map((c) => c.cd);
  const pts = {
    x: cloud.map((c) => c.x), y: cloud.map((c) => c.y), z: cloud.map((c) => c.z),
    mode: "markers", type: "scatter3d", name: "Dataset cars",
    text: cloud.map((c) => `${c.id}<br>Cd ${fmtCd(c.cd)}${c.disagree != null ? `<br>|Krig−Ridge| ${fmtCd(c.disagree)}` : ""}`),
    marker: {
      size: 2.4, color, colorscale: pcaMode === "disagree" ? "YlOrRd" : "Hot",
      colorbar: { title: pcaMode === "disagree" ? "|K−R|" : "Cd" }, opacity: 0.75,
    },
  };
  const you = {
    x: [pred.pca[0]], y: [pred.pca[1]], z: [pred.pca[2]],
    mode: "markers", type: "scatter3d", name: "Your design",
    marker: { size: 8, color: "#e08e4a" },
  };
  Plotly.react(el, [pts, you], {
    ...plotTheme(),
    margin: { t: 24, l: 0, r: 0, b: 0 },
    scene: {
      xaxis: { title: "PC1", gridcolor: "#343b50", color: "#9aa3b8" },
      yaxis: { title: "PC2", gridcolor: "#343b50", color: "#9aa3b8" },
      zaxis: { title: "PC3", gridcolor: "#343b50", color: "#9aa3b8" },
    },
  }, { displayModeBar: false, responsive: true });
}

function drawTornado(Plotly, t) {
  const el = view.querySelector("#tornado");
  if (!el || !t) return;
  const feat = schema.features.find((f) => f.name === t.name);
  Plotly.react(el, [
    { x: t.grid, y: t.hi, mode: "lines", line: { width: 0 }, showlegend: false, hoverinfo: "skip" },
    { x: t.grid, y: t.lo, mode: "lines", fill: "tonexty", fillcolor: "rgba(125,206,160,0.18)",
      line: { width: 0 }, name: "90% interval" },
    { x: t.grid, y: t.ridge, mode: "lines", name: "Ridge", line: { color: "#c9c3b4" } },
    { x: t.grid, y: t.kriging, mode: "lines", name: "Kriging", line: { color: "#d1495b" } },
    { x: t.grid, y: t.gbm, mode: "lines", name: "Boosting", line: { color: "#e0b04a" } },
    { x: [t.current, t.current], y: [Math.min(...t.lo), Math.max(...t.hi)],
      mode: "lines", name: "You", line: { dash: "dot", color: "#e08e4a" } },
  ], {
    ...plotTheme(),
    xaxis: { ...plotTheme().xaxis, title: feat?.label || t.name },
    yaxis: { ...plotTheme().yaxis, title: "Predicted Cd" },
  }, { displayModeBar: false, responsive: true });
}

function nearestIdx(arr, v) {
  let best = 0, d = Infinity;
  for (let i = 0; i < arr.length; i++) {
    const dd = Math.abs(arr[i] - v);
    if (dd < d) { d = dd; best = i; }
  }
  return best;
}

function drawSurface(Plotly, s, currentCd) {
  const el = view.querySelector("#surface");
  if (!el || !s) return;
  const xl = schema.features.find((f) => f.name === s.x_name)?.label || s.x_name;
  const yl = schema.features.find((f) => f.name === s.y_name)?.label || s.y_name;
  const ix = nearestIdx(s.x, s.current[0]);
  const iy = nearestIdx(s.y, s.current[1]);
  const zYou = currentCd ?? s.z[iy][ix];
  Plotly.react(el, [
    { z: s.z, x: s.x, y: s.y, type: "surface", colorscale: "Hot", showscale: true, colorbar: { title: "Cd" } },
    {
      x: [s.current[0]], y: [s.current[1]], z: [zYou],
      type: "scatter3d", mode: "markers", marker: { size: 5, color: "#5b8def" }, name: "You",
    },
  ], {
    ...plotTheme(),
    margin: { t: 24, l: 0, r: 0, b: 0 },
    scene: {
      xaxis: { title: xl, gridcolor: "#343b50", color: "#9aa3b8" },
      yaxis: { title: yl, gridcolor: "#343b50", color: "#9aa3b8" },
      zaxis: { title: "Ridge Cd", gridcolor: "#343b50", color: "#9aa3b8" },
    },
  }, { displayModeBar: false, responsive: true });
}

function drawParcoords(Plotly) {
  const el = view.querySelector("#parcoords");
  if (!el || !viz?.features) return;
  const dims = Object.keys(viz.features).map((a) => {
    const lab = schema.features.find((f) => f.name === a)?.label || a;
    const values = viz.features[a].slice();
    values.push(Number(state[a]));
    return { label: lab, values, tickvals: undefined };
  });
  const color = viz.cd.slice();
  color.push(Math.min(...viz.cd));
  Plotly.react(el, [{
    type: "parcoords",
    line: { color, colorscale: "Hot", showscale: true, colorbar: { title: "Cd" } },
    dimensions: dims,
  }], { ...plotTheme(), margin: { t: 40, l: 60, r: 20, b: 20 } }, { displayModeBar: false, responsive: true });
}

async function refresh() {
  setBusy(true);
  try {
    const tornado = view.querySelector("#tornado-feat")?.value || "A_Car_Length";
    const sx = view.querySelector("#surf-x")?.value || "A_Car_Length";
    const sy = view.querySelector("#surf-y")?.value || "A_Car_Roof_Height";
    const pred = await predictParams(state, { tornado, surface_x: sx, surface_y: sy });
    view.querySelector("[data-k=ridge]").textContent = fmtCd(pred.ridge);
    view.querySelector("[data-k=kriging]").textContent = fmtCd(pred.kriging);
    view.querySelector("[data-k=gbm]").textContent = fmtCd(pred.gbm);
    view.querySelector("[data-k=lo]").textContent = fmtCd(pred.interval90[0]);
    view.querySelector("[data-k=hi]").textContent = fmtCd(pred.interval90[1]);
    view.querySelector("[data-k=note]").textContent = pred.note;
    const pct = Math.round(pred.percentile);
    view.querySelector("[data-k=pct]").textContent =
      `Ridge Cd is around the ${pct}th percentile of ${pred.dataset_n.toLocaleString()} parametric cars. Lower is better.`;
    const hist = view.querySelector("[data-k=hist]");
    if (hist) hist.innerHTML = histHtml(pred.ridge);
    view.querySelector("[data-k=nn]").innerHTML = pred.neighbors.map(
      (n) => `<li><span class="mono">${n.id}</span> · true Cd ${fmtCd(n.cd)}</li>`
    ).join("");
    writeStudioHash(state);
    const Plotly = (await plotlyReady).default;
    drawPca(Plotly, pred);
    drawTornado(Plotly, pred.tornado);
    drawSurface(Plotly, pred.surface, pred.ridge);
    drawParcoords(Plotly);
  } catch (err) {
    const n = view.querySelector("[data-k=note]");
    if (n) n.textContent = `Prediction failed: ${err.message}`;
  } finally {
    setBusy(false);
  }
}

function applyPreset(p) {
  for (const f of schema.features) {
    if (p.features[f.name] != null) state[f.name] = p.features[f.name];
  }
  paintSliders();
  if (world) buildSchematic(world.scene, schema, state);
  refresh();
}

export async function renderStudio(root) {
  [schema, cloud, presets, viz] = await Promise.all([
    getJson("/api/schema"),
    getJson("/api/pca-cloud"),
    getJson("/api/presets"),
    getJson("/api/viz-cloud").catch(() => null),
  ]);
  state = valuesFromDefaults();
  applyIncomingHash();
  root.innerHTML = `
    <div class="hero sticky-hero busy">
      <div class="hero-top">
        <h1>Predicted drag</h1>
        <p class="hint">Lower Cd is better. Cards update as you move the knobs.</p>
      </div>
      <div class="cards">
        <div class="card ridge"><div class="k">Ridge</div><div class="v" data-k="ridge">Predicting…</div></div>
        <div class="card krig"><div class="k">Kriging (GP)</div><div class="v" data-k="kriging">Predicting…</div></div>
        <div class="card gbm"><div class="k">Grad. boosting</div><div class="v" data-k="gbm">Predicting…</div></div>
        <div class="card bayes"><div class="k">90% interval</div><div class="v"><span data-k="lo">…</span>–<span data-k="hi">…</span></div></div>
      </div>
      <p class="note" data-k="pct">Comparing to the dataset…</p>
      <div data-k="hist"></div>
    </div>
    <details class="about">
      <summary>What am I looking at?</summary>
      <p class="lede">These 23 knobs describe the <em>smooth-underbody</em> cars. Ridge, boosting, and Kriging
      predict Cd in milliseconds. The 3D car is a schematic, not a CFD mesh. Kriging and the neural net
      were trained on different car families — use Gallery for PointNet on real meshes.</p>
    </details>
    <div class="row presets" id="presets"></div>
    <div class="grid studio">
      <div class="panel" id="sliders">${slidersHtml()}</div>
      <div>
        <p class="note" data-k="note"></p>
        <div class="panel">
          <h3>Schematic shape (illustration)</h3>
          <div class="canvas-wrap" id="schematic"></div>
        </div>
        <div class="panel" style="margin-top:0.8rem">
          <h3>Where you sit in design space</h3>
          <p class="note">PCA of the 23 parameters. Toggle colour: true Cd, or where Kriging disagrees with Ridge.</p>
          <div class="row">
            <button class="btn" data-pca="cd">Colour by Cd</button>
            <button class="btn" data-pca="disagree">Colour by |Kriging − Ridge|</button>
          </div>
          <div id="pca"></div>
        </div>
        <div class="panel" style="margin-top:0.8rem">
          <h3>Sensitivity · one knob at a time</h3>
          <p class="note">Other knobs stay put. The green band is the 90% interval from the Bayesian linear model.</p>
          <select id="tornado-feat">${featOptions("A_Car_Length")}</select>
          <div class="chart short" id="tornado"></div>
        </div>
        <div class="panel" style="margin-top:0.8rem">
          <h3>Cd surface · two knobs</h3>
          <p class="note">Ridge prediction while the other 21 knobs stay at your current setting.</p>
          <div class="row">
            <label>X <select id="surf-x">${featOptions("A_Car_Length")}</select></label>
            <label>Y <select id="surf-y">${featOptions("A_Car_Roof_Height")}</select></label>
          </div>
          <div class="chart" id="surface"></div>
        </div>
        <div class="panel" style="margin-top:0.8rem">
          <h3>Parallel coordinates</h3>
          <p class="note">Each polyline is a dataset car, coloured by true Cd. Drag an axis to filter.</p>
          <div class="chart" id="parcoords"></div>
        </div>
        <div class="panel" style="margin-top:0.8rem">
          <h3>Nearest dataset neighbours</h3>
          <ul data-k="nn"></ul>
        </div>
      </div>
    </div>`;
  view = root;
  view.querySelector("#presets").innerHTML = presets.map((p) =>
    `<button class="btn" data-preset="${p.id}">${p.label}${p.cd != null ? ` · ${fmtCd(p.cd)}` : ""}</button>`
  ).join("") + `<button class="btn" id="copy-link">Copy link</button>`;
  const el = root.querySelector("#schematic");
  world = makeRenderer(el);
  buildSchematic(world.scene, schema, state);
  const bump = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      buildSchematic(world.scene, schema, state);
      await refresh();
    }, 120);
  };
  root.querySelectorAll("input[data-param]").forEach((inp) => {
    inp.addEventListener("input", () => {
      state[inp.dataset.param] = Number(inp.value);
      root.querySelector(`[data-val="${inp.dataset.param}"]`).textContent = Number(inp.value).toFixed(2);
      bump();
    });
  });
  root.querySelector("#tornado-feat").onchange = () => refresh();
  root.querySelector("#surf-x").onchange = () => refresh();
  root.querySelector("#surf-y").onchange = () => refresh();
  root.querySelectorAll("[data-pca]").forEach((b) => {
    b.onclick = () => { pcaMode = b.dataset.pca; refresh(); };
  });
  root.querySelector("#presets").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-preset]");
    if (btn) {
      const p = presets.find((x) => x.id === btn.dataset.preset);
      if (p) applyPreset(p);
      return;
    }
    if (e.target.id === "copy-link") {
      writeStudioHash(state);
      navigator.clipboard?.writeText(location.href);
      e.target.textContent = "Copied";
      setTimeout(() => { e.target.textContent = "Copy link"; }, 1200);
    }
  });
  await refresh();
}
