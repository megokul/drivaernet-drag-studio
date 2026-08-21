import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export function makeRenderer(el) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setClearColor(0x121826, 1);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(el.clientWidth, el.clientHeight);
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x121826);
  const camera = new THREE.PerspectiveCamera(40, el.clientWidth / Math.max(el.clientHeight, 1), 0.05, 200);
  camera.position.set(4.2, 1.8, 5.2);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  const hemi = new THREE.HemisphereLight(0xe8eef8, 0x3a4258, 1.4);
  const key = new THREE.DirectionalLight(0xfff6e8, 1.8);
  key.position.set(4, 8, 3);
  const fill = new THREE.DirectionalLight(0xb8d4ff, 0.7);
  fill.position.set(-5, 3, -2);
  scene.add(hemi, key, fill, new THREE.AmbientLight(0xffffff, 0.45));
  const grid = new THREE.GridHelper(12, 12, 0x2a3144, 0x1c2230);
  grid.position.y = 0;
  scene.add(grid);
  function resize() {
    const w = el.clientWidth, h = el.clientHeight;
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }
  window.addEventListener("resize", resize);
  function loop() {
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(loop);
  }
  loop();
  return { scene, camera, controls, renderer, resize };
}

function lerp(a, b, t) { return a + (b - a) * t; }

function unit(schema, name, value) {
  const f = schema.features.find((x) => x.name === name);
  if (!f) return 0.5;
  const span = f.max - f.min || 1;
  return Math.min(1, Math.max(0, (value - f.min) / span));
}

/** Schematic car — illustration only, not a CFD mesh. */
export function buildSchematic(scene, schema, params) {
  const old = scene.getObjectByName("schematic");
  if (old) scene.remove(old);
  const root = new THREE.Group();
  root.name = "schematic";
  const L = lerp(3.9, 5.2, unit(schema, "A_Car_Length", params.A_Car_Length));
  const W = lerp(1.6, 2.15, unit(schema, "A_Car_Width", params.A_Car_Width));
  const H = lerp(1.15, 1.65, unit(schema, "A_Car_Roof_Height", params.A_Car_Roof_Height));
  const green = lerp(0.12, 0.38, unit(schema, "A_Car_Green_House_Angle", params.A_Car_Green_House_Angle));
  const trunk = lerp(-0.15, 0.25, unit(schema, "B_Trunklid_Angle", params.B_Trunklid_Angle));
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xb8c0cc, metalness: 0.55, roughness: 0.35 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x4a5a70, metalness: 0.2, roughness: 0.15 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x222226, roughness: 0.9 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(L, H * 0.45, W), bodyMat);
  body.position.y = H * 0.28;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(L * 0.48, H * 0.42, W * 0.88), glassMat);
  cabin.position.set(-L * 0.02, H * 0.58, 0);
  cabin.rotation.z = -green * 0.4;
  const boot = new THREE.Mesh(new THREE.BoxGeometry(L * 0.22, H * 0.28, W * 0.9), bodyMat);
  boot.position.set(L * 0.32, H * 0.38, 0);
  boot.rotation.z = trunk;
  root.add(body, cabin, boot);
  const wheel = new THREE.CylinderGeometry(H * 0.18, H * 0.18, 0.18, 18);
  for (const [x, z] of [[-L * 0.28, W * 0.48], [-L * 0.28, -W * 0.48], [L * 0.28, W * 0.48], [L * 0.28, -W * 0.48]]) {
    const w = new THREE.Mesh(wheel, tireMat);
    w.rotation.z = Math.PI / 2;
    w.position.set(x, H * 0.18, z);
    root.add(w);
  }
  scene.add(root);
}

const loader = new GLTFLoader();

function residualTint(residual) {
  const t = Math.max(-1, Math.min(1, residual / 0.012));
  const under = new THREE.Color(0x5ec8ff);
  const mid = new THREE.Color(0xf4efe6);
  const over = new THREE.Color(0xff7a45);
  if (t < 0) return under.clone().lerp(mid, 1 + t);
  return mid.clone().lerp(over, t);
}

function carMaterials(color) {
  const mesh = new THREE.MeshBasicMaterial({
    color,
    side: THREE.DoubleSide,
    vertexColors: false,
  });
  const points = new THREE.PointsMaterial({
    color,
    size: 5,
    sizeAttenuation: false,
  });
  return { mesh, points };
}

function paintCar(obj, color) {
  const { mesh, points } = carMaterials(color);
  obj.traverse((ch) => {
    if (!ch.geometry) return;
    if (ch.geometry.attributes.color) ch.geometry.deleteAttribute("color");
    if (!ch.geometry.attributes.normal) ch.geometry.computeVertexNormals();
    if (ch.isMesh) {
      ch.material = mesh;
      const overlay = ch.getObjectByName("surfacePts");
      if (overlay) ch.remove(overlay);
      const pts = new THREE.Points(ch.geometry, points);
      pts.name = "surfacePts";
      ch.add(pts);
    } else if (ch.isPoints) {
      ch.material = points;
    }
  });
}

export function loadMesh(scene, url, camera, controls, residual = 0, name = "carMesh") {
  const old = scene.getObjectByName(name);
  if (old) scene.remove(old);
  const color = residualTint(residual);
  return new Promise((resolve, reject) => {
    loader.load(url, (gltf) => {
      const obj = gltf.scene;
      obj.name = name;
      const box = new THREE.Box3().setFromObject(obj);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      obj.position.sub(center);
      obj.position.y += size.y / 2;
      paintCar(obj, color);
      scene.add(obj);
      const maxDim = Math.max(size.x, size.y, size.z);
      camera.position.set(maxDim * 1.4, maxDim * 0.55, maxDim * 1.6);
      controls.target.set(0, size.y * 0.25, 0);
      resolve(obj);
    }, undefined, reject);
  });
}
