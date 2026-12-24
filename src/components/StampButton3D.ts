import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export interface Stamp3DController {
  setLabel(label: string): void;
  setLoading(loading: boolean): void;
  setDisabled(disabled: boolean): void;
  setPressed(pressed: boolean): void;
  setHovered(hovered: boolean): void;
  setPointerNormalized(nx: number, ny: number): void;
  triggerStampPulse(): void;
  dispose(): void;
}

const CANVAS_W = 320;
const CANVAS_H = 148;

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

/**
 * Custom dark-studio HDR softbox environment.
 * Keeping the region behind the camera dark prevents flat-face washout while crisp
 * strip-light reflections glide across the rounded chamfers, parting seam, and concave dish.
 */
function createStudioSoftboxEnv(renderer: THREE.WebGLRenderer): {
  envTarget: THREE.WebGLRenderTarget;
  pmrem: THREE.PMREMGenerator;
} {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0c1b12);

  // Overhead horizontal key strip softbox (crisp top-bevel catchlight)
  const topStripGeo = new THREE.PlaneGeometry(14, 1.4);
  const topStripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5.2, 5.5, 5.3) });
  const topStrip = new THREE.Mesh(topStripGeo, topStripMat);
  topStrip.position.set(0, 7.2, 2.2);
  topStrip.lookAt(0, 0, 0);
  envScene.add(topStrip);

  // Left vertical kicker strip
  const sideGeo = new THREE.PlaneGeometry(1.15, 8);
  const leftMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.8, 3.5) });
  const leftStrip = new THREE.Mesh(sideGeo, leftMat);
  leftStrip.position.set(-7.5, 1.2, 2.5);
  leftStrip.lookAt(0, 0, 0);
  envScene.add(leftStrip);

  // Right cool-emerald accent rim strip
  const rightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 3.8, 2.5) });
  const rightStrip = new THREE.Mesh(sideGeo, rightMat);
  rightStrip.position.set(7.5, 0.8, 1.8);
  rightStrip.lookAt(0, 0, 0);
  envScene.add(rightStrip);

  // Emerald bounce floor card (colors bottom bevels with authentic refraction)
  const floorGeo = new THREE.PlaneGeometry(16, 12);
  const floorMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 1.35, 0.78) });
  const floorCard = new THREE.Mesh(floorGeo, floorMat);
  floorCard.position.set(0, -6.5, 1.5);
  floorCard.lookAt(0, 0, 0);
  envScene.add(floorCard);

  // Soft wide ambient fill card behind camera-left (prevents crushing R/B channels to 0!)
  const fillGeo = new THREE.PlaneGeometry(12, 8);
  const fillMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.8, 1.0, 0.88) });
  const fillCard = new THREE.Mesh(fillGeo, fillMat);
  fillCard.position.set(-3.5, 4.5, -5.0);
  fillCard.lookAt(0, 0, 0);
  envScene.add(fillCard);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envTarget = pmrem.fromScene(envScene, 0.03);

  topStripGeo.dispose();
  topStripMat.dispose();
  sideGeo.dispose();
  leftMat.dispose();
  rightMat.dispose();
  floorGeo.dispose();
  floorMat.dispose();
  fillGeo.dispose();
  fillMat.dispose();

  return { envTarget, pmrem };
}

/**
 * ACES-compensated cool pine-emerald albedo so rendered sRGB mid-face lands tightly on
 * exact Robots Guild brand emerald #0f8a44 (rgb 15, 138, 68) and shadow #0a6e35.
 */
function createEmeraldEnamelMap(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "#24b86a");
  grad.addColorStop(0.3, "#1ca85e");
  grad.addColorStop(0.72, "#148c4c");
  grad.addColorStop(1, "#0d6e3b");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const rand = createSeededRandom(8899);
  for (let i = 0; i < 4200; i += 1) {
    const x = rand() * w;
    const y = rand() * h;
    ctx.fillStyle = rand() > 0.5 ? "rgba(255,255,255,0.018)" : "rgba(0,0,0,0.024)";
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Analytic tangent-space concave thumb-dish normal map + subtle inner-bevel AO texture.
 * Curves studio lighting across the flat top patch with true per-pixel PBR normals and
 * ZERO geometry clipping / z-fighting against the solid keycap body.
 */
function createConcaveDishMaps(): {
  normalMap: THREE.CanvasTexture;
  colorMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 128;

  const nCanvas = document.createElement("canvas");
  nCanvas.width = w;
  nCanvas.height = h;
  const nCtx = nCanvas.getContext("2d")!;
  const nImg = nCtx.createImageData(w, h);

  const cCanvas = document.createElement("canvas");
  cCanvas.width = w;
  cCanvas.height = h;
  const cCtx = cCanvas.getContext("2d")!;
  const cImg = cCtx.createImageData(w, h);

  const rand = createSeededRandom(4404);
  for (let py = 0; py < h; py += 1) {
    const ny = (py / (h - 1) - 0.5) * 2;
    for (let px = 0; px < w; px += 1) {
      const nx = (px / (w - 1) - 0.5) * 2;
      const r2 = nx * nx * 0.92 + ny * ny * 1.05;
      const idx = (py * w + px) * 4;

      let dHx = 0;
      let dHy = 0;
      let ao = 1;

      if (r2 < 1) {
        const s = 1 - r2;
        // Concave parabolic slope pointing smoothly toward center
        const strength = 0.72;
        dHx = 2 * s * nx * 0.92 * strength;
        dHy = 2 * s * ny * 1.05 * strength;
        // Gentle sculpted ambient occlusion right along upper inner lip
        const rimBand = Math.exp(-Math.pow((Math.sqrt(r2) - 0.88) / 0.14, 2));
        ao = 1 - rimBand * 0.08 * (ny < 0 ? 1.25 : 0.45);
      }

      const noise = (rand() - 0.5) * 0.05;
      const vecX = -dHx + noise;
      const vecY = dHy + noise;
      const vecZ = 1;
      const len = Math.hypot(vecX, vecY, vecZ);

      nImg.data[idx] = Math.round(((vecX / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((vecY / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((vecZ / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      // Cool emerald base slightly boosted in R/B to survive ACES filmic at exact #0f8a44 (15,138,68)!
      const shade = ao * (1 - ny * 0.09);
      cImg.data[idx] = Math.min(255, Math.round(30 * shade));
      cImg.data[idx + 1] = Math.min(255, Math.round(166 * shade));
      cImg.data[idx + 2] = Math.min(255, Math.round(98 * shade));
      cImg.data[idx + 3] = 255;
    }
  }

  nCtx.putImageData(nImg, 0, 0);
  cCtx.putImageData(cImg, 0, 0);

  const normalMap = new THREE.CanvasTexture(nCanvas);
  normalMap.anisotropy = 4;

  const colorMap = new THREE.CanvasTexture(cCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.anisotropy = 4;

  return { normalMap, colorMap };
}

function createZonedMicroGrainTextures(): {
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const rCanvas = document.createElement("canvas");
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext("2d")!;
  const rImg = rCtx.createImageData(size, size);

  const bCanvas = document.createElement("canvas");
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext("2d")!;
  const bImg = bCtx.createImageData(size, size);

  const rand = createSeededRandom(2027);
  for (let y = 0; y < size; y += 1) {
    const ny = (y / size - 0.5) * 2;
    for (let x = 0; x < size; x += 1) {
      const nx = (x / size - 0.5) * 2;
      const dist = Math.min(1, Math.hypot(nx * 0.9, ny * 1.1));
      const n = rand();
      const baseRough = 104 - dist * 60;
      const rv = Math.max(26, Math.min(142, Math.floor(baseRough + (n - 0.5) * 26)));
      const bv = Math.floor(104 + n * 48 * (1 - dist * 0.4));
      const idx = (y * size + x) * 4;
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;

      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  const bumpMap = new THREE.CanvasTexture(bCanvas);
  roughnessMap.anisotropy = 4;
  bumpMap.anisotropy = 4;

  return { roughnessMap, bumpMap };
}

function createCausticShadowTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w / 2, h * 0.55);
  ctx.scale(1, 0.43);
  const caustic = ctx.createRadialGradient(0, 0, 18, 0, 0, 198);
  caustic.addColorStop(0, "rgba(15, 138, 68, 0.34)");
  caustic.addColorStop(0.45, "rgba(15, 138, 68, 0.15)");
  caustic.addColorStop(0.76, "rgba(15, 138, 68, 0.05)");
  caustic.addColorStop(1, "rgba(15, 138, 68, 0)");
  ctx.fillStyle = caustic;
  ctx.beginPath();
  ctx.arc(0, 0, 198, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.filter = "blur(14px)";
  ctx.fillStyle = "rgba(8, 72, 34, 0.26)";
  ctx.beginPath();
  ctx.roundRect(w * 0.16, h * 0.34, w * 0.68, h * 0.34, 34);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.filter = "blur(4.5px)";
  ctx.fillStyle = "rgba(4, 46, 22, 0.4)";
  ctx.beginPath();
  ctx.roundRect(w * 0.19, h * 0.35, w * 0.62, h * 0.29, 28);
  ctx.fill();
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createRoundedFlatPatch(width: number, height: number, radius: number): THREE.BufferGeometry {
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw, hh);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const geo = new THREE.ShapeGeometry(shape, 24);
  // Normalize UVs cleanly to [0..1] across the patch bounds
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i += 1) {
    uv.setXY(i, (pos.getX(i) + hw) / width, (pos.getY(i) + hh) / height);
  }
  uv.needsUpdate = true;
  return geo;
}

function taperKeycapGeometry(geometry: THREE.BufferGeometry, halfDepth: number): void {
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, (halfDepth - z) / (halfDepth * 2)));
    pos.setX(i, pos.getX(i) * (1 + t * 0.044));
    pos.setY(i, pos.getY(i) * (1 + t * 0.072));
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
}

function createPerimeterSeamGeometry(
  width: number,
  height: number,
  radius: number,
  tubeRadius: number,
): THREE.BufferGeometry {
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw, hh);
  const pts: THREE.Vector3[] = [];
  const arcSegs = 12;

  const pushArc = (cx: number, cy: number, a0: number, a1: number) => {
    for (let i = 0; i <= arcSegs; i += 1) {
      const a = a0 + ((a1 - a0) * i) / arcSegs;
      pts.push(new THREE.Vector3(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0));
    }
  };

  pushArc(hw - r, -hh + r, -Math.PI / 2, 0);
  pushArc(hw - r, hh - r, 0, Math.PI / 2);
  pushArc(-hw + r, hh - r, Math.PI / 2, Math.PI);
  pushArc(-hw + r, -hh + r, Math.PI, Math.PI * 1.5);

  const curve = new THREE.CatmullRomCurve3(pts, true, "catmullrom", 0.15);
  return new THREE.TubeGeometry(curve, 128, tubeRadius, 8, true);
}

function renderLegendToCanvas(
  canvas: HTMLCanvasElement,
  label: string,
  spinnerAngle: number | null,
): void {
  const ctx = canvas.getContext("2d")!;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const upper = label.toUpperCase();
  ctx.font = '600 94px "Poppins", "Onest", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const letterSpacingPx = 8;
  const chars = [...upper];
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const textWidth =
    widths.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1) * letterSpacingPx;

  const hasSpinner = spinnerAngle !== null;
  const spinnerRadius = 28;
  const spinnerGap = 38;
  const totalWidth = hasSpinner ? spinnerRadius * 2 + spinnerGap + textWidth : textWidth;

  let cursorX = w / 2 - totalWidth / 2;
  const cy = h / 2 + 2;

  if (hasSpinner && spinnerAngle !== null) {
    const sx = cursorX + spinnerRadius;
    ctx.save();
    ctx.translate(sx, cy - 2);
    ctx.rotate(spinnerAngle);
    ctx.strokeStyle = "rgba(4, 48, 22, 0.55)";
    ctx.lineWidth = 11;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(0, 3, spinnerRadius, 0, Math.PI * 1.45);
    ctx.stroke();

    ctx.strokeStyle = "rgba(250, 255, 252, 0.99)";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, 0, spinnerRadius, 0, Math.PI * 1.45);
    ctx.stroke();
    ctx.restore();

    cursorX += spinnerRadius * 2 + spinnerGap;
  }

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]!;
    const cw = widths[i]!;
    const cx = cursorX + cw / 2;

    ctx.fillStyle = "rgba(3, 44, 21, 0.58)";
    ctx.fillText(ch, cx, cy + 5);

    ctx.fillStyle = "rgba(252, 255, 253, 0.99)";
    ctx.fillText(ch, cx, cy);

    cursorX += cw + letterSpacingPx;
  }
}

export function mountStampButton3D(
  canvas: HTMLCanvasElement,
  initialLabel: string,
  onContextLost?: () => void,
): Stamp3DController | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
      premultipliedAlpha: true,
    });
  } catch {
    return null;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  renderer.setSize(CANVAS_W, CANVAS_H, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(25, CANVAS_W / CANVAS_H, 0.1, 30);
  const baseCamPos = new THREE.Vector3(0, -1.16, 5.45);
  camera.position.copy(baseCamPos);
  camera.lookAt(0, -0.02, -0.02);

  // Custom dark-studio softbox HDR (rich #0f8a44 face + sharp bevel strip highlights!)
  const { envTarget, pmrem } = createStudioSoftboxEnv(renderer);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.88;

  const keyLight = new THREE.DirectionalLight(0xfffef8, 1.38);
  keyLight.position.set(4.4, 5.0, 4.2);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xdff9ec, 0.5);
  fillLight.position.set(-4.2, -0.4, 3.2);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xb5ffd7, 0.72);
  rimLight.position.set(-1.6, 4.4, -3.5);
  scene.add(rimLight);

  const causticLight = new THREE.PointLight(0x28e878, 0.28, 3.4, 2);
  causticLight.position.set(0, -0.18, -0.22);
  scene.add(causticLight);

  const enamelMap = createEmeraldEnamelMap();
  const dishMaps = createConcaveDishMaps();
  const grainTex = createZonedMicroGrainTextures();
  const shadowTex = createCausticShadowTexture();

  const legendCanvas = document.createElement("canvas");
  legendCanvas.width = 1024;
  legendCanvas.height = 256;
  let currentLabel = initialLabel;
  renderLegendToCanvas(legendCanvas, currentLabel, null);
  const legendTex = new THREE.CanvasTexture(legendCanvas);
  legendTex.colorSpace = THREE.SRGBColorSpace;
  legendTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const root = new THREE.Group();
  scene.add(root);

  // 1. Ground contact occlusion + translucent #0f8a44 caustic pool (NO outer bezel frame!)
  const shadowGeo = new THREE.PlaneGeometry(5.1, 2.55);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.94,
  });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.position.set(0, -0.14, -0.34);
  root.add(shadowMesh);

  // 2. Frameless sculpted emerald keycap monolith
  const keycapGroup = new THREE.Group();
  root.add(keycapGroup);

  const CAP_DEPTH = 0.52;
  const capGeo = new RoundedBoxGeometry(3.28, 0.78, CAP_DEPTH, 16, 0.165);
  taperKeycapGeometry(capGeo, CAP_DEPTH / 2);

  const capMat = new THREE.MeshPhysicalMaterial({
    map: enamelMap,
    color: 0xffffff,
    metalness: 0.06,
    roughness: 1,
    roughnessMap: grainTex.roughnessMap,
    bumpMap: grainTex.bumpMap,
    bumpScale: 0.005,
    clearcoat: 0.82,
    clearcoatRoughness: 0.13,
    reflectivity: 0.9,
    emissive: new THREE.Color(0x0f8a44),
    emissiveIntensity: 0.22,
    envMapIntensity: 0.76,
  });
  const capMesh = new THREE.Mesh(capGeo, capMat);
  keycapGroup.add(capMesh);

  // 3. Flat rounded top patch with analytic tangent-space concave normalMap (ZERO burial/clipping!)
  // Sized strictly inside flat top bounds (1.4853 x 0.2353 half-extents -> 2.86 x 0.44 patch).
  const dishGeo = createRoundedFlatPatch(2.86, 0.44, 0.1);
  const dishMat = new THREE.MeshPhysicalMaterial({
    map: dishMaps.colorMap,
    normalMap: dishMaps.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    metalness: 0.02,
    roughness: 0.42,
    clearcoat: 0.28,
    clearcoatRoughness: 0.26,
    emissive: new THREE.Color(0x0f8a44),
    emissiveIntensity: 0.28,
    envMapIntensity: 0.44,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const dishMesh = new THREE.Mesh(dishGeo, dishMat);
  dishMesh.position.set(0, 0, CAP_DEPTH / 2 + 0.0015);
  keycapGroup.add(dishMesh);

  // 4. Precision 360° molded micro-parting seam (computed exact half-extents at z=0.04: 1.6705 x 0.4019)
  const seamGeo = createPerimeterSeamGeometry(3.346, 0.808, 0.166, 0.0085);
  const seamMat = new THREE.MeshStandardMaterial({
    color: 0x054822,
    metalness: 0.35,
    roughness: 0.28,
    envMapIntensity: 1.0,
  });
  const seamMesh = new THREE.Mesh(seamGeo, seamMat);
  seamMesh.position.set(0, 0, 0.04);
  keycapGroup.add(seamMesh);

  // 5. Recessed subtle hardware status LED hairline seated exactly proud on the lower front chamfer
  // Surface at z=0.165 computed analytically at y=-0.3793 (normal tilt ~0.44 rad).
  const pipGeo = new RoundedBoxGeometry(0.48, 0.028, 0.016, 4, 0.008);
  const pipMat = new THREE.MeshBasicMaterial({
    color: 0x5fffa4,
    transparent: true,
    opacity: 0.65,
    toneMapped: false,
  });
  const pipMesh = new THREE.Mesh(pipGeo, pipMat);
  pipMesh.position.set(0, -0.382, 0.169);
  pipMesh.rotation.x = 0.44;
  keycapGroup.add(pipMesh);

  // 6. Crisp flat double-shot ivory legend sitting cleanly at +0.005 above cap top face
  const legendGeo = new THREE.PlaneGeometry(2.68, 0.62);
  const legendMat = new THREE.MeshBasicMaterial({
    map: legendTex,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const legendMesh = new THREE.Mesh(legendGeo, legendMat);
  legendMesh.position.set(0, 0, CAP_DEPTH / 2 + 0.005);
  keycapGroup.add(legendMesh);

  // Spring-damper physical state
  let travel = 0;
  let travelVel = 0;
  let tiltX = 0;
  let tiltXVel = 0;
  let tiltY = 0;
  let tiltYVel = 0;
  let camX = 0;
  let camY = 0;
  let glow = 0.24;
  let glowTargetPulse = 0;

  let isHovered = false;
  let isPressed = false;
  let isLoading = false;
  let isDisabled = false;
  let pointerNx = 0;
  let pointerNy = 0;
  let spinnerAngle = 0;
  let disposed = false;
  let rafId = 0;
  let lastTime = performance.now();

  const REST_Z = 0.04;

  function stepSpring(val: number, vel: number, target: number, k: number, c: number, dt: number) {
    const force = -k * (val - target) - c * vel;
    const nextVel = vel + force * dt;
    const nextVal = val + nextVel * dt;
    return [nextVal, nextVel] as const;
  }

  function renderFrame(now: number) {
    rafId = 0;
    if (disposed) return;

    const dt = Math.min(0.032, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    const travelTarget = isPressed
      ? -0.205
      : isLoading
        ? -0.135
        : isHovered && !isDisabled
          ? 0.045
          : 0;

    const tiltXTarget = isHovered && !isPressed && !isDisabled ? -pointerNy * 0.165 : 0;
    const tiltYTarget = isHovered && !isPressed && !isDisabled ? pointerNx * 0.185 : 0;

    [travel, travelVel] = stepSpring(travel, travelVel, travelTarget, 490, 24, dt);
    [tiltX, tiltXVel] = stepSpring(tiltX, tiltXVel, tiltXTarget, 220, 21, dt);
    [tiltY, tiltYVel] = stepSpring(tiltY, tiltYVel, tiltYTarget, 220, 21, dt);

    const targetCamX = isHovered ? pointerNx * 0.3 : 0;
    const targetCamY = isHovered ? -pointerNy * 0.14 : 0;
    camX += (targetCamX - camX) * Math.min(1, dt * 8);
    camY += (targetCamY - camY) * Math.min(1, dt * 8);

    glowTargetPulse = Math.max(0, glowTargetPulse - dt * 2.1);
    const loadingBreath = isLoading ? 0.58 + Math.sin(now * 0.0058) * 0.34 : 0;
    const targetGlow = Math.max(
      isPressed ? 0.96 : isHovered && !isDisabled ? 0.45 : 0.24,
      loadingBreath,
      glowTargetPulse,
    );
    glow += (targetGlow - glow) * Math.min(1, dt * 11);

    keycapGroup.position.z = REST_Z + travel;
    keycapGroup.rotation.x = tiltX;
    keycapGroup.rotation.y = tiltY;

    const pressRatio = Math.max(0, Math.min(1, -travel / 0.205));
    const liftRatio = Math.max(0, Math.min(1, travel / 0.045));
    const shadowScale = 1 + pressRatio * 0.048 + liftRatio * 0.032;
    shadowMesh.scale.set(shadowScale, shadowScale, 1);
    shadowMesh.position.y = -0.14 + pressRatio * 0.055;
    shadowMat.opacity = 0.94 - liftRatio * 0.1 + pressRatio * 0.06;

    pipMat.opacity = Math.min(1, 0.42 + glow * 0.62);
    pipMesh.scale.x = isLoading ? 0.85 + Math.sin(now * 0.0058) * 0.22 : 1;
    causticLight.intensity = 0.24 + glow * 2.0;
    capMat.emissiveIntensity = 0.2 + glow * 0.16;

    camera.position.set(baseCamPos.x + camX, baseCamPos.y + camY, baseCamPos.z);
    camera.lookAt(0, -0.02, -0.02);

    if (isLoading) {
      spinnerAngle += dt * 5.8;
      renderLegendToCanvas(legendCanvas, currentLabel, spinnerAngle);
      legendTex.needsUpdate = true;
    }

    renderer.render(scene, camera);

    const settled =
      !isLoading &&
      glowTargetPulse < 0.01 &&
      Math.abs(travel - travelTarget) < 0.0007 &&
      Math.abs(travelVel) < 0.002 &&
      Math.abs(tiltX - tiltXTarget) < 0.0007 &&
      Math.abs(tiltY - tiltYTarget) < 0.0007 &&
      Math.abs(camX - targetCamX) < 0.001 &&
      Math.abs(camY - targetCamY) < 0.001 &&
      Math.abs(glow - targetGlow) < 0.005;

    if (!settled) {
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  function wake() {
    if (disposed || rafId !== 0) return;
    lastTime = performance.now();
    rafId = requestAnimationFrame(renderFrame);
  }

  if (typeof document !== "undefined" && document.fonts?.ready) {
    document.fonts.ready
      .then(() => {
        if (disposed) return;
        renderLegendToCanvas(legendCanvas, currentLabel, isLoading ? spinnerAngle : null);
        legendTex.needsUpdate = true;
        wake();
      })
      .catch(() => undefined);
  }

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    onContextLost?.();
  };
  canvas.addEventListener("webglcontextlost", handleContextLost);

  renderFrame(performance.now());

  return {
    setLabel(label: string) {
      if (label === currentLabel) return;
      currentLabel = label;
      renderLegendToCanvas(legendCanvas, currentLabel, isLoading ? spinnerAngle : null);
      legendTex.needsUpdate = true;
      wake();
    },
    setLoading(loading: boolean) {
      if (loading === isLoading) return;
      isLoading = loading;
      if (!loading) {
        renderLegendToCanvas(legendCanvas, currentLabel, null);
        legendTex.needsUpdate = true;
      }
      wake();
    },
    setDisabled(disabled: boolean) {
      isDisabled = disabled;
      wake();
    },
    setPressed(pressed: boolean) {
      if (pressed && !isPressed) {
        glowTargetPulse = 1.0;
      }
      isPressed = pressed;
      wake();
    },
    setHovered(hovered: boolean) {
      isHovered = hovered;
      if (!hovered) {
        pointerNx = 0;
        pointerNy = 0;
      }
      wake();
    },
    setPointerNormalized(nx: number, ny: number) {
      pointerNx = Math.max(-1, Math.min(1, nx));
      pointerNy = Math.max(-1, Math.min(1, ny));
      wake();
    },
    triggerStampPulse() {
      glowTargetPulse = 1.0;
      travelVel -= 2.6;
      wake();
    },
    dispose() {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      shadowGeo.dispose();
      shadowMat.dispose();
      capGeo.dispose();
      capMat.dispose();
      dishGeo.dispose();
      dishMat.dispose();
      seamGeo.dispose();
      seamMat.dispose();
      pipGeo.dispose();
      pipMat.dispose();
      legendGeo.dispose();
      legendMat.dispose();
      enamelMap.dispose();
      dishMaps.normalMap.dispose();
      dishMaps.colorMap.dispose();
      grainTex.roughnessMap.dispose();
      grainTex.bumpMap.dispose();
      shadowTex.dispose();
      legendTex.dispose();
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
