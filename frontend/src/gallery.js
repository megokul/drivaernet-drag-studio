import { getJson, fmtCd } from "./api.js";
import { makeRenderer, loadMesh } from "./car3d.js";

const plotlyReady = import("plotly.js-dist-min");

const GEOM_LABELS = {
  length: "Length", width: "Width", height: "Height", surf_area: "Surface area",
  hull_vol: "Hull volume", hull_area: "Hull area", boxiness: "Boxiness",
  slender_lw: "L/W", slender_lh: "L/H", slender_hw: "H/W",
  sil_front: "Front shadow", sil_side: "Side shadow", sil_top: "Top shadow",
  frontal_area: "Frontal area",
};

function errPn(c) { return Math.abs(c.cd_pointnet - c.cd_true); }
function errRidge(c) { return c.cd_ridge14 == null ? Infinity : Math.abs(c.cd_ridge14 - c.cd_true); }

function sortCars(cars, mode) {
  const copy = cars.slice();
  if (mode === "pn") copy.sort((a, b) => errPn(b) - errPn(a));
  else if (mode === "ridge") copy.sort((a, b) => errRidge(b) - errRidge(a));
  else if (mode === "high") copy.sort((a, b) => b.cd_true - a.cd_true);
  else copy.sort((a, b) => a.cd_true - b.cd_true);
  return copy;
}

function means(cars) {
  const keys = Object.keys(cars[0]?.geom || {});
  const m = {};
  for (const k of keys) {
    const vals = cars.map((c) => c.geom?.[k]).filter((v) => v != null && !Number.isNaN(v));
    m[k] = vals.reduce((a, b) => a + b, 0) / (vals.length || 1);
  }
  return m;
}

async function drawRadar(el, car, avg) {
  if (!el || !car.geom) return;
  const Plotly = (await plotlyReady).default;
  const keys = Object.keys(car.geom);
  const theta = keys.map((k) => GEOM_LABELS[k] || k);
  const scale = (k, v) => {
    const a = avg[k] || 1;
    return a ? v / a : 1;
  };
  Plotly.react(el, [
    { type: "scatterpolar", r: keys.map((k) => 1), theta, fill: "toself", name: "Gallery mean",
      line: { color: "#9aa3b8" }, fillcolor: "rgba(154,163,184,0.15)" },
    { type: "scatterpolar", r: keys.map((k) => scale(k, car.geom[k])), theta, fill: "toself", name: car.id,
      line: { color: "#e08e4a" }, fillcolor: "rgba(224,142,74,0.2)" },
  ], {
    paper_bgcolor: "#1a1f2b", font: { color: "#e7e3d8", size: 11 },
    polar: { bgcolor: "#1a1f2b", radialaxis: { gridcolor: "#343b50", range: [0, 1.6] },
      angularaxis: { gridcolor: "#343b50" } },
    legend: { orientation: "h" }, margin: { t: 24, b: 24, l: 40, r: 40 },
  }, { displayModeBar: false, responsive: true });
}

export async function renderGallery(root) {
  const cars = await getJson("/api/gallery");
  const avg = means(cars);
  let mode = "cd";
  let q = "";
  root.innerHTML = `
    <h1>Mesh gallery</h1>
    <p class="lede">Official test cars from the detailed-underbody subset. Mesh colour is PointNet residual
    (blue = under-predicted drag, red = over-predicted). The 14-number Ridge is the same-car baseline.</p>
    <p class="warn">These cars have no 23-parameter vector, so Kriging cannot score them. Use Studio for Kriging.</p>
    <div class="grid gallery-layout">
      <div class="panel">
        <select id="sort">
          <option value="cd">Sort by true Cd</option>
          <option value="high">Sort by highest Cd</option>
          <option value="pn">Sort by PointNet error</option>
          <option value="ridge">Sort by 14-number error</option>
        </select>
        <input id="filter" placeholder="Filter id…" style="width:100%;margin:0.5rem 0;padding:0.35rem;background:#12151c;color:#e7e3d8;border:1px solid #343b50;border-radius:6px" />
        <ul class="car-list" id="list"></ul>
      </div>
      <div>
        <div class="cards" id="nums"></div>
        <div class="panel" style="margin-top:0.8rem">
          <h3>Surface mesh · coloured by PointNet error</h3>
          <p class="note">Whole-car tint (we do not have per-face CFD residuals). Ivory is a close prediction; cyan under-predicts, orange over-predicts.</p>
          <div class="canvas-wrap tall" id="viewer"></div>
        </div>
        <div class="panel" style="margin-top:0.8rem">
          <h3>14 features vs gallery mean</h3>
          <p class="note">Each spoke is a descriptor, scaled so the gallery mean sits at 1.</p>
          <div class="chart short" id="radar"></div>
        </div>
      </div>
    </div>
    <div class="panel" style="margin-top:1rem">
      <h3>Lowest vs highest Cd</h3>
      <p class="note">Same camera family, two extremes of this test set.</p>
      <div class="compare">
        <div><p class="mono" id="lo-label"></p><div class="canvas-wrap" id="lo-view"></div></div>
        <div><p class="mono" id="hi-label"></p><div class="canvas-wrap" id="hi-view"></div></div>
      </div>
    </div>`;
  const list = root.querySelector("#list");
  const drawList = () => {
    const rows = sortCars(cars, mode).filter((c) => c.id.toLowerCase().includes(q.toLowerCase()));
    list.innerHTML = rows.map((c) =>
      `<li data-id="${c.id}"><span class="mono">${c.id}</span><br>
       Cd ${fmtCd(c.cd_true)} · PN err ${fmtCd(errPn(c))}</li>`
    ).join("");
    return rows;
  };
  drawList();
  root.querySelector("#filter").oninput = (e) => { q = e.target.value; drawList(); };
  root.querySelector("#sort").onchange = (e) => { mode = e.target.value; drawList(); };
  const world = makeRenderer(root.querySelector("#viewer"));
  async function select(id) {
    const c = cars.find((x) => x.id === id);
    if (!c) return;
    list.querySelectorAll("li").forEach((li) => li.classList.toggle("sel", li.dataset.id === id));
    const residual = c.cd_pointnet - c.cd_true;
    root.querySelector("#nums").innerHTML = `
      <div class="card"><div class="k">True CFD Cd</div><div class="v">${fmtCd(c.cd_true)}</div></div>
      <div class="card net"><div class="k">RegPointNet (cached)</div><div class="v">${fmtCd(c.cd_pointnet)}</div></div>
      <div class="card ridge"><div class="k">Ridge · 14 features</div><div class="v">${fmtCd(c.cd_ridge14)}</div></div>
      <div class="card"><div class="k">PointNet residual</div><div class="v">${residual >= 0 ? "+" : ""}${fmtCd(residual)}</div></div>`;
    if (c.mesh) {
      try { await loadMesh(world.scene, c.mesh, world.camera, world.controls, residual); }
      catch { /* keep previous */ }
    }
    drawRadar(root.querySelector("#radar"), c, avg);
  }
  list.addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (li) select(li.dataset.id);
  });
  const lo = cars.reduce((a, b) => (a.cd_true < b.cd_true ? a : b));
  const hi = cars.reduce((a, b) => (a.cd_true > b.cd_true ? a : b));
  root.querySelector("#lo-label").textContent = `${lo.id} · Cd ${fmtCd(lo.cd_true)}`;
  root.querySelector("#hi-label").textContent = `${hi.id} · Cd ${fmtCd(hi.cd_true)}`;
  if (lo.mesh && hi.mesh) {
    const wLo = makeRenderer(root.querySelector("#lo-view"));
    const wHi = makeRenderer(root.querySelector("#hi-view"));
    loadMesh(wLo.scene, lo.mesh, wLo.camera, wLo.controls, lo.cd_pointnet - lo.cd_true, "loMesh");
    loadMesh(wHi.scene, hi.mesh, wHi.camera, wHi.controls, hi.cd_pointnet - hi.cd_true, "hiMesh");
  }
  if (cars[0]) select(sortCars(cars, mode)[0].id);
}
