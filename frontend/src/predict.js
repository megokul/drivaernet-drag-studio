// Client-side port of app.py's /api/predict/params — 100% in the browser,
// so the site is fully static (Netlify). The math is validated against sklearn
// in code/export_web_client.py (max error < 1e-5 on random slider inputs).

let MODELS = null;      // models.json (loaded once)
let NB = null;          // neighbors.json (lazy — nearest-neighbour panel only)
let nbPromise = null;

export async function loadModels() {
  if (!MODELS) MODELS = await fetch("/data/models.json").then((r) => r.json());
  // kick off the (larger) neighbour data in the background; don't block predict
  if (!nbPromise) {
    nbPromise = fetch("/data/neighbors.json")
      .then((r) => r.json())
      .then((d) => { NB = d; })
      .catch(() => { NB = null; });
  }
  return MODELS;
}

function clampScale(m, features) {
  const names = m.feature_names, meta = m.param_meta;
  const { mean, scale } = m.scaler;
  const xs = new Float64Array(names.length);
  for (let i = 0; i < names.length; i++) {
    const p = meta[names[i]];
    let v = Number(features[names[i]]);
    if (!Number.isFinite(v)) v = 0;
    if (p) {
      let lo = p.min, hi = p.max;
      if (hi < lo) [lo, hi] = [hi, lo];
      v = Math.min(hi, Math.max(lo, v));
    }
    xs[i] = (v - mean[i]) / scale[i];
  }
  return xs;
}

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function ridgePred(m, xs) { return dot(xs, m.ridge.coef) + m.ridge.intercept; }

function gbmPred(m, xs) {
  const g = m.gbm;
  let out = g.baseline;
  for (const tr of g.trees) {
    const { leaf, f, t, l, r } = tr;
    let i = 0;
    while (!leaf[i]) i = xs[f[i]] <= t[i] ? l[i] : r[i];
    out += tr.v[i];
  }
  return out;
}

function krigMean(m, xs) {
  const k = m.kriging, X = k.Xtrain, a = k.alpha, ls = k.length_scale;
  const inv2 = ls.map((s) => 1 / (s * s));
  let acc = 0;
  for (let j = 0; j < X.length; j++) {
    const row = X[j];
    let sq = 0;
    for (let d = 0; d < row.length; d++) {
      const diff = row[d] - xs[d];
      sq += diff * diff * inv2[d];
    }
    acc += k.const * Math.exp(-0.5 * sq) * a[j];
  }
  return acc * k.y_std + k.y_mean;
}

function bayesMeanStd(m, xs) {
  const b = m.bayes;
  const mu = dot(xs, b.coef) + b.intercept;
  // var = xsᵀ Σ xs + 1/alpha
  let quad = 0;
  for (let i = 0; i < xs.length; i++) {
    let si = 0;
    const row = b.sigma[i];
    for (let j = 0; j < xs.length; j++) si += row[j] * xs[j];
    quad += xs[i] * si;
  }
  return [mu, Math.sqrt(quad + 1 / b.alpha)];
}

function pcaXyz(m, xs) {
  const { components, mean } = m.pca;
  const c = xs.map((v, i) => v - mean[i]);
  return components.map((comp) => dot(comp, c));
}

function percentile(m, value) {
  // fraction of sorted training Cd <= value, as a percent
  const ys = m.y_sorted;
  let lo = 0, hi = ys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ys[mid] <= value) lo = mid + 1; else hi = mid;
  }
  return (lo / ys.length) * 100;
}

function neighbors(xs, k = 5) {
  if (!NB) return [];
  const X = NB.X, dists = new Array(X.length);
  for (let j = 0; j < X.length; j++) {
    const row = X[j];
    let s = 0;
    for (let d = 0; d < row.length; d++) { const diff = row[d] - xs[d]; s += diff * diff; }
    dists[j] = [Math.sqrt(s), j];
  }
  dists.sort((p, q) => p[0] - q[0]);
  return dists.slice(0, k).map(([dist, j]) => ({ id: NB.ids[j], cd: NB.y[j], distance: dist }));
}

// mirror of app.py _sweep: vary one feature across its range
function sweep(m, features, name, steps = 25) {
  const meta = m.param_meta[name];
  if (!meta) return null;
  const grid = [], ridge = [], gbm = [], krig = [], lo = [], hi = [];
  for (let i = 0; i < steps; i++) {
    const g = meta.min + (meta.max - meta.min) * (i / (steps - 1));
    const xs = clampScale(m, { ...features, [name]: g });
    grid.push(g);
    ridge.push(ridgePred(m, xs));
    gbm.push(gbmPred(m, xs));
    krig.push(krigMean(m, xs));
    const [mu, sd] = bayesMeanStd(m, xs);
    lo.push(mu - m.z90 * sd);
    hi.push(mu + m.z90 * sd);
  }
  let cur = Number(features[name]);
  if (!Number.isFinite(cur)) cur = meta.min;
  return { name, grid, ridge, kriging: krig, gbm, lo, hi, current: cur };
}

// mirror of app.py _surface: 2-knob Ridge Cd grid
function surface(m, features, xName, yName, steps = 15) {
  const mx = m.param_meta[xName], my = m.param_meta[yName];
  if (!mx || !my) return null;
  const xs = [], ys = [], z = [];
  for (let i = 0; i < steps; i++) xs.push(mx.min + (mx.max - mx.min) * (i / (steps - 1)));
  for (let i = 0; i < steps; i++) ys.push(my.min + (my.max - my.min) * (i / (steps - 1)));
  for (let yi = 0; yi < steps; yi++) {
    const row = [];
    for (let xi = 0; xi < steps; xi++) {
      const scaled = clampScale(m, { ...features, [xName]: xs[xi], [yName]: ys[yi] });
      row.push(ridgePred(m, scaled));
    }
    z.push(row);
  }
  return { x_name: xName, y_name: yName, x: xs, y: ys, z,
    current: [Number(features[xName]), Number(features[yName])] };
}

export async function predict(features, extra = {}) {
  const m = await loadModels();
  const xs = clampScale(m, features);
  const ridge = ridgePred(m, xs);
  const gbm = gbmPred(m, xs);
  const kriging = krigMean(m, xs);
  const [mu, sd] = bayesMeanStd(m, xs);
  const xyz = pcaXyz(m, xs);
  const out = {
    ridge, gbm, kriging,
    bayes_mean: mu, bayes_std: sd,
    interval90: [mu - m.z90 * sd, mu + m.z90 * sd],
    percentile: percentile(m, ridge),
    dataset_n: m.dataset_n,
    pca: [xyz[0], xyz[1], xyz[2]],
    neighbors: neighbors(xs),
    note: m.note,
  };
  if (extra.tornado) out.tornado = sweep(m, features, extra.tornado);
  if (extra.surface_x && extra.surface_y) out.surface = surface(m, features, extra.surface_x, extra.surface_y);
  return out;
}
