"""Interactive DrivAerNet++ drag-surrogate demo (CPU only)."""
from __future__ import annotations

import json
import os
import time
from collections import defaultdict, deque
from pathlib import Path

import numpy as np
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from joblib import load
from pydantic import BaseModel, Field
from starlette.middleware.base import BaseHTTPMiddleware

HERE = Path(__file__).resolve().parent
ART = HERE / "artifacts"
STATIC = HERE / "static"
Z90 = 1.6448536269514722
RATE_N, RATE_WINDOW = 15, 1.0

_origins = [o.strip() for o in os.environ.get("CORS_ORIGINS", "*").split(",") if o.strip()]

app = FastAPI(
    title="DrivAerNet drag studio",
    version="1.0.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


class CacheControlMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        response = await call_next(request)
        path = request.url.path
        if path.startswith("/meshes/") or path.startswith("/assets/"):
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        elif path.startswith("/api/") and path not in ("/api/predict/params", "/api/health"):
            response.headers["Cache-Control"] = "public, max-age=3600"
        return response


app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)
app.add_middleware(CacheControlMiddleware)
app.add_middleware(GZipMiddleware, minimum_size=500)

_parametric = None
_schema = None
_gallery = None
_charts = None
_cloud = None
_presets = None
_viz = None
_hits: dict[str, deque] = defaultdict(deque)


def parametric():
    global _parametric
    if _parametric is None:
        path = ART / "parametric_models.joblib"
        if not path.exists():
            raise HTTPException(503, "Run code/export_web_artifacts.py first")
        _parametric = load(path)
    return _parametric


def load_json(name, cache_attr):
    cached = globals()[cache_attr]
    if cached is None:
        path = ART / name
        if not path.exists():
            raise HTTPException(503, f"Missing {name}")
        globals()[cache_attr] = json.loads(path.read_text(encoding="utf-8"))
    return globals()[cache_attr]


def rate_limit(ip: str):
    now = time.monotonic()
    q = _hits[ip]
    while q and now - q[0] > RATE_WINDOW:
        q.popleft()
    if len(q) >= RATE_N:
        raise HTTPException(429, "Too many predictions; wait a moment.")
    q.append(now)


def clamp_features(m, raw: dict) -> np.ndarray:
    names = m["feature_names"]
    meta = {it["name"]: it for it in m["param_meta"]}
    missing = [n for n in names if n not in raw]
    if missing:
        raise HTTPException(400, f"Missing features: {missing[:8]}")
    vals = []
    for n in names:
        v = float(raw[n])
        p = meta.get(n)
        if p:
            lo, hi = float(p["min"]), float(p["max"])
            if hi < lo:
                lo, hi = hi, lo
            v = min(hi, max(lo, v))
        vals.append(v)
    return np.array([vals], dtype=np.float64)


class PredictIn(BaseModel):
    features: dict[str, float] = Field(..., description="23 design parameters")
    tornado: str | None = None
    surface_x: str | None = None
    surface_y: str | None = None


def _predict_matrix(m, Xs):
    ridge = m["ridge"].predict(Xs)
    gbm = m["gbm"].predict(Xs)
    krig = m["kriging"].predict(Xs)
    mu, sd = m["bayes"].predict(Xs, return_std=True)
    return ridge, gbm, krig, mu, sd


def _sweep(m, base_row, name, steps=25):
    names = m["feature_names"]
    meta = {it["name"]: it for it in m["param_meta"]}
    if name not in names or name not in meta:
        return None
    lo, hi = float(meta[name]["min"]), float(meta[name]["max"])
    grid = np.linspace(lo, hi, steps)
    idx = names.index(name)
    X = np.tile(base_row, (steps, 1))
    X[:, idx] = grid
    Xs = m["scaler"].transform(X)
    ridge, gbm, krig, mu, sd = _predict_matrix(m, Xs)
    return {
        "name": name,
        "grid": grid.tolist(),
        "ridge": ridge.tolist(),
        "kriging": krig.tolist(),
        "gbm": gbm.tolist(),
        "lo": (mu - Z90 * sd).tolist(),
        "hi": (mu + Z90 * sd).tolist(),
        "current": float(base_row[idx]),
    }


def _surface(m, base_row, x_name, y_name, steps=15):
    names = m["feature_names"]
    meta = {it["name"]: it for it in m["param_meta"]}
    if x_name not in names or y_name not in names or x_name not in meta or y_name not in meta:
        return None
    xs = np.linspace(float(meta[x_name]["min"]), float(meta[x_name]["max"]), steps)
    ys = np.linspace(float(meta[y_name]["min"]), float(meta[y_name]["max"]), steps)
    ix, iy = names.index(x_name), names.index(y_name)
    X = np.tile(base_row, (steps * steps, 1))
    gx, gy = np.meshgrid(xs, ys)
    X[:, ix] = gx.ravel()
    X[:, iy] = gy.ravel()
    z = m["ridge"].predict(m["scaler"].transform(X)).reshape(steps, steps)
    return {
        "x_name": x_name, "y_name": y_name,
        "x": xs.tolist(), "y": ys.tolist(),
        "z": z.tolist(),
        "current": [float(base_row[ix]), float(base_row[iy])],
    }


@app.get("/api/health")
def health():
    return {"ok": True, "has_models": (ART / "parametric_models.joblib").exists()}


@app.get("/api/schema")
def schema():
    return load_json("schema.json", "_schema")


@app.get("/api/gallery")
def gallery():
    return load_json("gallery.json", "_gallery")


@app.get("/api/charts")
def charts():
    return load_json("charts.json", "_charts")


@app.get("/api/pca-cloud")
def pca_cloud():
    return load_json("pca_cloud.json", "_cloud")


@app.get("/api/presets")
def presets():
    return load_json("presets.json", "_presets")


@app.get("/api/viz-cloud")
def viz_cloud():
    return load_json("viz_cloud.json", "_viz")


@app.post("/api/predict/params")
def predict_params(body: PredictIn, request: Request):
    ip = request.client.host if request.client else "unknown"
    rate_limit(ip)
    m = parametric()
    x = clamp_features(m, body.features)
    xs = m["scaler"].transform(x)
    ridge, gbm, krig, mu, sd = _predict_matrix(m, xs)
    ridge, gbm, krig = float(ridge[0]), float(gbm[0]), float(krig[0])
    mu, sd = float(mu[0]), float(sd[0])
    xyz = m["pca"].transform(xs)[0]
    y = m["y"]
    percentile = float((y <= ridge).mean() * 100)
    diff = m["X_scaled"] - xs
    dist = np.sqrt((diff * diff).sum(axis=1))
    nn = np.argsort(dist)[:5]
    neighbors = [
        {"id": m["ids"][int(i)], "cd": float(y[int(i)]), "distance": float(dist[int(i)])}
        for i in nn
    ]
    out = {
        "ridge": ridge,
        "gbm": gbm,
        "kriging": krig,
        "bayes_mean": mu,
        "bayes_std": sd,
        "interval90": [mu - Z90 * sd, mu + Z90 * sd],
        "percentile": percentile,
        "dataset_n": int(len(y)),
        "pca": [float(xyz[0]), float(xyz[1]), float(xyz[2])],
        "neighbors": neighbors,
        "note": (
            f"Ridge and gradient boosting trained on {m['other_train_n']} cars. "
            f"Kriging trained on {m['gp_train_n']} cars so it stays fast on 1 GB RAM."
        ),
    }
    base = x[0]
    if body.tornado:
        out["tornado"] = _sweep(m, base, body.tornado)
    if body.surface_x and body.surface_y:
        out["surface"] = _surface(m, base, body.surface_x, body.surface_y)
    return out


if (ART / "meshes").is_dir():
    app.mount("/meshes", StaticFiles(directory=ART / "meshes"), name="meshes")

if STATIC.is_dir():
    app.mount("/", StaticFiles(directory=STATIC, html=True), name="spa")
