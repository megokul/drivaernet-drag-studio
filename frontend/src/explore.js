import { getJson } from "./api.js";

const layoutBase = {
  paper_bgcolor: "#1a1f2b", plot_bgcolor: "#1a1f2b",
  font: { color: "#e7e3d8", size: 12 },
  margin: { t: 48, r: 24, b: 48, l: 56 },
  legend: { orientation: "h" },
  xaxis: { gridcolor: "#343b50", zerolinecolor: "#343b50" },
  yaxis: { gridcolor: "#343b50", zerolinecolor: "#343b50" },
};

const COLORS = {
  "Kriging (GP)": "#d1495b",
  "Random Forest": "#7dcea0",
  "Grad Boosting": "#e0b04a",
  "Ridge (linear)": "#c9c3b4",
  "RegPointNet": "#5b8def",
  "Ridge · 14 features": "#c9c3b4",
};

function plot(Plotly, id, data, layout) {
  Plotly.newPlot(id, data, { ...layoutBase, ...layout }, { responsive: true, displayModeBar: false });
}

function nearestSize(sizes, n) {
  return sizes.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a));
}

export async function renderExplore(root) {
  const Plotly = (await import("plotly.js-dist-min")).default;
  const c = await getJson("/api/charts");
  const sizes = [...new Set(c.crossover.map((r) => r.train_size))].sort((a, b) => a - b);
  root.innerHTML = `
    <h1>Explore the study</h1>
    <p class="lede">The same numbers as the article, plotted so you can rotate and hover.
    Two car families, four modelling tracks, one practical question: how many simulations before a model is useful?</p>
    <div class="panel">
      <h2>Data-hunger crossover</h2>
      <p class="note">Scrub training-set size. At small N the 14-number Ridge is already useful; the point-cloud net needs a runway.</p>
      <label class="hint">Training cars
        <input type="range" id="n-scrub" min="${sizes[0]}" max="${sizes[sizes.length - 1]}" value="${sizes[0]}" />
        <strong id="n-val">${sizes[0]}</strong>
      </label>
      <p class="lede" id="n-readout"></p>
      <div class="chart" id="c-cross"></div>
    </div>
    <div class="panel"><h2>Sample efficiency</h2>
      <p class="note">Test R² vs training cars. Ridge starts useful; Kriging does not own the small-data regime here.</p>
      <div class="chart" id="c-eff"></div></div>
    <div class="panel"><h2>Training cost vs size</h2>
      <p class="note">Exact Kriging grows expensive. Ridge does not notice.</p>
      <div class="chart" id="c-cost"></div></div>
    <div class="panel"><h2>Parity · cached PointNet</h2>
      <div class="chart" id="c-par"></div></div>
    <div class="panel"><h2>Are the error bars honest?</h2>
      <p class="note">A 90% interval should catch the truth about 90% of the time. The band is ±1 std across seeds.</p>
      <div class="chart" id="c-cal"></div></div>
    <div class="panel"><h2>Active learning vs random</h2>
      <p class="note">Letting the model pick the next simulation did not beat random on this near-linear problem.</p>
      <div class="chart" id="c-al"></div></div>`;

  const models = [...new Set(c.sample_efficiency.map((r) => r.model))];

  function drawCross(n) {
    const snap = nearestSize(sizes, n);
    root.querySelector("#n-val").textContent = snap;
    const row = c.crossover.find((r) => r.train_size === snap);
    root.querySelector("#n-readout").textContent = row
      ? `At ${snap} cars: 14-number Ridge R² = ${row.ridge14?.toFixed(3) ?? "—"} · PointNet R² = ${row.pointnet?.toFixed(3) ?? "—"}.`
      : "";
    plot(Plotly, "c-cross", [
      { x: c.crossover.map((r) => r.train_size), y: c.crossover.map((r) => r.ridge14), name: "Ridge · 14 features", mode: "lines+markers", line: { color: COLORS["Ridge (linear)"] } },
      { x: c.crossover.map((r) => r.train_size), y: c.crossover.map((r) => r.pointnet), name: "RegPointNet", mode: "lines+markers", line: { color: COLORS.RegPointNet } },
      { x: [snap, snap], y: [0, 1], mode: "lines", name: "Budget", line: { dash: "dot", color: "#e08e4a" }, hoverinfo: "skip" },
    ], { xaxis: { title: "Training cars", ...layoutBase.xaxis }, yaxis: { title: "Test R²", range: [0, 1], ...layoutBase.yaxis } });
  }
  drawCross(sizes[0]);
  root.querySelector("#n-scrub").oninput = (e) => drawCross(Number(e.target.value));

  plot(Plotly, "c-eff", models.map((m) => {
    const rows = c.sample_efficiency.filter((r) => r.model === m);
    return { x: rows.map((r) => r.train_size), y: rows.map((r) => r.R2),
      error_y: { type: "data", array: rows.map((r) => r.R2_std || 0), visible: true },
      name: m, mode: "lines+markers", line: { color: COLORS[m] || "#aaa" } };
  }), { title: "Test R² vs training-set size", xaxis: { title: "Training cars", ...layoutBase.xaxis }, yaxis: { title: "R²", ...layoutBase.yaxis } });

  const costModels = models.filter((m) => m !== "RegPointNet");
  plot(Plotly, "c-cost", costModels.map((m) => {
    const rows = c.sample_efficiency.filter((r) => r.model === m && r.fit_s != null);
    return { x: rows.map((r) => r.train_size), y: rows.map((r) => r.fit_s),
      name: m, mode: "lines+markers", line: { color: COLORS[m] || "#aaa" } };
  }), { title: "Fit time (s)", xaxis: { title: "Training cars", ...layoutBase.xaxis }, yaxis: { title: "seconds", type: "log", ...layoutBase.yaxis } });

  const lo = Math.min(...c.parity.map((p) => Math.min(p.true, p.pred)));
  const hi = Math.max(...c.parity.map((p) => Math.max(p.true, p.pred)));
  plot(Plotly, "c-par", [
    { x: c.parity.map((p) => p.true), y: c.parity.map((p) => p.pred), mode: "markers", text: c.parity.map((p) => p.id), marker: { color: COLORS.RegPointNet, size: 8 }, name: "Test cars" },
    { x: [lo, hi], y: [lo, hi], mode: "lines", name: "Ideal", line: { dash: "dash", color: "#9aa3b8" } },
  ], { xaxis: { title: "True Cd", ...layoutBase.xaxis }, yaxis: { title: "Predicted Cd", ...layoutBase.yaxis } });

  const empHi = c.calibration.map((r) => r.empirical + (r.std || 0));
  const empLo = c.calibration.map((r) => r.empirical - (r.std || 0));
  plot(Plotly, "c-cal", [
    { x: c.calibration.map((r) => r.nominal), y: empHi, mode: "lines", line: { width: 0 }, showlegend: false, hoverinfo: "skip" },
    { x: c.calibration.map((r) => r.nominal), y: empLo, mode: "lines", fill: "tonexty",
      fillcolor: "rgba(224,176,74,0.2)", line: { width: 0 }, name: "±1 std (seeds)" },
    { x: c.calibration.map((r) => r.nominal), y: c.calibration.map((r) => r.empirical), mode: "lines+markers", name: "Empirical coverage", line: { color: COLORS["Grad Boosting"] } },
    { x: [0.5, 0.95], y: [0.5, 0.95], mode: "lines", name: "Perfect", line: { dash: "dash", color: "#9aa3b8" } },
  ], { xaxis: { title: "Nominal interval", ...layoutBase.xaxis }, yaxis: { title: "Empirical coverage", ...layoutBase.yaxis } });

  const strats = [...new Set(c.active_learning.map((r) => r.strategy))];
  const stratColor = { random: "#c9c3b4", gp_uncertainty: "#d1495b", maximin: "#5b8def" };
  plot(Plotly, "c-al", strats.map((s) => {
    const rows = c.active_learning.filter((r) => r.strategy === s);
    return { x: rows.map((r) => r.n_labeled), y: rows.map((r) => r.R2), name: s, mode: "lines", line: { color: stratColor[s] || "#aaa" } };
  }), { xaxis: { title: "Labeled cars", ...layoutBase.xaxis }, yaxis: { title: "Test R²", ...layoutBase.yaxis } });
}
