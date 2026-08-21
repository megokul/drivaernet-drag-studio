# DrivAerNet drag studio

Interactive demo of the classical-vs-neural drag study. One Docker image, sized for an AWS free-tier `t3.micro` (1 GB RAM).

**License:** DrivAerNet++ data are **CC BY-NC 4.0**. This site is for non-commercial, educational use.

## What you get

| Page | What it is |
|---|---|
| **Studio** | 23 design sliders. Live Ridge, boosting, and Kriging Cd plus a 90% interval. Sensitivity sweep, two-knob Cd surface, parallel coordinates, and PCA (colour by Cd or |Kriging−Ridge|). Schematic 3D car, not a CFD mesh. |
| **Gallery** | 86 official test meshes, tinted by PointNet residual. Sort by error, 14-feature radar vs gallery mean, lowest vs highest Cd side-by-side. |
| **Explore** | Interactive Plotly charts from the study: training-size scrubber on the crossover, calibration ±1 std band, sample efficiency, cost, parity, active learning. |
| **Explainer** | Plain-language notes (point cloud, Kriging, why the net needed a runway). |

Two car families stay separate on purpose: Kriging never sees the gallery meshes, and the neural net never sees the sliders.

## Deploy to Netlify (fully static, free) — recommended

No backend, no server bill: the 23-slider prediction (Ridge, HistGBM, Kriging GP
mean, and the BayesianRidge 90% interval) runs **in the browser** from exported
model coefficients, and the former API endpoints are static JSON. Everything is a
CDN file.

**1. Export the client artifacts** (one-time, needs the local models):

```powershell
E:\MyProjects\DrivAerNet\.venv\Scripts\python.exe -W ignore code\export_web_client.py
```

Writes `web/frontend/public/data/*.json` (incl. `models.json`, `neighbors.json`)
and copies the meshes into `web/frontend/public/meshes/`. The script re-implements
every model in NumPy and asserts it matches scikit-learn (< 1e-5) before writing,
so the JS port in `web/frontend/src/predict.js` is known-correct.

**2. Deploy.** `netlify.toml` (repo root) sets build = `cd web/frontend && npm
install && npm run build`, publish = `web/static`. Either connect the repo in the
Netlify UI, or from the repo root:

```powershell
npm i -g netlify-cli
netlify deploy --build --prod
```

Purely static: no CORS, no rate limiting, no AWS. Re-run step 1 whenever the models
change, then redeploy. (`npm run dev` in `web/frontend` also works standalone now —
Vite serves the JSON and meshes from `public/`, so no uvicorn needed for local dev.)

## One-time artifact export (laptop)

Needs the local STL folder and the project venv (sklearn, trimesh, `fast_simplification`):

```powershell
E:\MyProjects\DrivAerNet\.venv\Scripts\python.exe -W ignore code/export_web_artifacts.py
```

Writes `web/artifacts/` (pickled models, `gallery.json`, `charts.json`, decimated `.glb` files). Run this **before** `docker compose build`.

## Run locally (no Docker)

```powershell
# API
cd E:\MyProjects\DrivAerNet
.\.venv\Scripts\pip.exe install -r web/requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app:app --app-dir web --host 127.0.0.1 --port 8000

# Frontend (another terminal)
cd web\frontend
npm install
npm run dev
```

Open http://127.0.0.1:5173 — Vite proxies `/api` and `/meshes` to port 8000.

Production-style local build:

```powershell
cd E:\MyProjects\DrivAerNet\web\frontend
npm install
npm run build
cd E:\MyProjects\DrivAerNet\web
E:\MyProjects\DrivAerNet\.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8000
```

Then open http://127.0.0.1:8000.

## Docker

From the repo root, after artifacts exist:

```powershell
docker compose up --build
```

App is on http://localhost (port 80 → 8000). Memory is capped at **768 MB** on a 1 GB `t3.micro`.
The image is about **590 MB** (numpy/scipy/sklearn); that still fits easily in the 30 GB free-tier disk.

Save an image tarball for scp (no ECR):

```powershell
docker save drivaernet-studio:latest -o drivaernet-studio.tar
```

## Go live (public portfolio)

The app is a working demo on HTTP. A public URL needs HTTPS, a stable IP, and a billing tripwire. Domain purchase and Cloudflare clicks stay on your accounts.

### 0. Alarm first

In AWS Budgets, create a **$1** monthly alarm on estimated charges. Open port 80 to the world only after this exists.

### 1. One `t3.micro` (or `t2.micro`)

- **≤ 30 GB gp3** EBS. No load balancer, RDS, NAT, or ECR.
- Allocate an **Elastic IP** and associate it while the instance is running (free only while attached to a running instance).
- Security group: **tcp/80** from `0.0.0.0/0`; **tcp/22** from your IP only. Do **not** add an ALB.

Free-tier clock:

- Account created **before 15 Jul 2025**: typically 750 h/month of `t3.micro`/`t2.micro` for 12 months.
- Account created **on or after 15 Jul 2025**: credits / ~6 months; same machine, different billing.

This is a burstable micro instance. The footer already says the demo may sleep. After the free period it will bill; stop the instance if you are not showing it.

### 2. Run the container

On Amazon Linux 2023 / Ubuntu:

```bash
sudo yum install -y docker    # or: sudo apt install docker.io docker-compose-v2
sudo systemctl enable --now docker
sudo usermod -aG docker $USER   # then log out/in
```

```bash
scp drivaernet-studio.tar docker-compose.yml ec2-user@<elastic-ip>:~
ssh ec2-user@<elastic-ip>
docker load -i drivaernet-studio.tar
docker compose up -d
```

Confirm `http://<elastic-ip>/` and `http://<elastic-ip>/api/health`.

Optional: lock CORS to your domain when you have one:

```bash
# on the instance, in the same folder as docker-compose.yml
echo CORS_ORIGINS=https://your.domain > .env
docker compose up -d
```

### 3. HTTPS with Cloudflare (recommended, free)

Keep origin HTTP :80. Cloudflare terminates TLS so you do not run Caddy or an AWS load balancer.

1. Add your domain to Cloudflare; point an **A** record at the Elastic IP.
2. Set the record to **Proxied** (orange cloud).
3. SSL/TLS mode **Flexible** (browser ↔ Cloudflare is HTTPS; Cloudflare ↔ EC2 is HTTP).
4. Optional: always-HTTPS redirect in Cloudflare rules.

Fallback without Cloudflare: install Caddy on the box, listen 443, reverse-proxy to `127.0.0.1:8000`, open tcp/443. That is extra moving parts on 1 GB RAM; prefer Cloudflare.

### 4. Share

Studio encodes the 23 knobs in the URL hash (`#studio?A_Car_Length=…`). **Copy link** on the Studio page sends a specific design.

## Out of scope (shown in the UI)

- Generating a true CFD mesh from sliders
- Live PointNet on this host (no GPU; weights are not in the image)
- Shipping the 10 GB STL zip

## Layout

```
web/
  app.py                 FastAPI
  artifacts/             models + glTF + JSON  (from export script)
  frontend/              Vite source
  static/                production build (from npm run build)
  requirements.txt
Dockerfile
docker-compose.yml
code/export_web_artifacts.py
```
