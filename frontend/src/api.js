import { predict } from "./predict.js";

// Static build (Netlify): the former API endpoints are just JSON files, and
// prediction runs in the browser. This map keeps the callers unchanged.
const STATIC_MAP = {
  "/api/schema": "/data/schema.json",
  "/api/gallery": "/data/gallery.json",
  "/api/charts": "/data/charts.json",
  "/api/pca-cloud": "/data/pca_cloud.json",
  "/api/presets": "/data/presets.json",
  "/api/viz-cloud": "/data/viz_cloud.json",
};

export async function getJson(url) {
  const target = STATIC_MAP[url] || url;
  const r = await fetch(target);
  if (!r.ok) throw new Error(`${target} ${r.status}`);
  return r.json();
}

export async function predictParams(features, extra = {}) {
  return predict(features, extra);
}

export function fmtCd(x) {
  return x == null || Number.isNaN(x) ? "—" : Number(x).toFixed(4);
}

export function parseStudioParams() {
  const raw = (location.hash || "").replace(/^#/, "");
  const qs = raw.includes("?") ? raw.slice(raw.indexOf("?") + 1) : "";
  return new URLSearchParams(qs);
}

export function writeStudioHash(features) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(features)) qs.set(k, Number(v).toFixed(4));
  history.replaceState(null, "", `#studio?${qs.toString()}`);
}
