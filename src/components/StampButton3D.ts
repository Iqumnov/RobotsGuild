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
 * Natural soft-box photography studio (broad diffused overhead skylight + gentle side fill
 * + dark rear wall so the front face stays calm, deep, and velvety at exact #0f8a44).
 */
function createStudioEnv(renderer: THREE.WebGLRenderer): {
  envTarget: THREE.WebGLRenderTarget;
  pmrem: THREE.PMREMGenerator;
} {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0d1b13);

  // Broad soft overhead skylight positioned above camera reflection line
  const skyGeo = new THREE.PlaneGeometry(18, 4.2);
  const skyMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 3.6, 3.5) });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.position.set(0, 7.6, 1.8);
  sky.lookAt(0, 0, 0);
  envScene.add(sky);

  // Subtle soft left-side window fill
  const winGeo = new THREE.PlaneGeometry(3.2, 9);
  const winMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 2.1, 1.95) });
  const win = new THREE.Mesh(winGeo, winMat);
  win.position.set(-8.2, 1.4, 2.2);
  win.lookAt(0, 0, 0);
  envScene.add(win);

  // Gentle right kicker
  const kickGeo = new THREE.PlaneGeometry(2.2, 8);
  const kickMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.9, 1.8, 1.3) });
  const kick = new THREE.Mesh(kickGeo, kickMat);
  kick.position.set(8.2, 0.8, 1.6);
  kick.lookAt(0, 0, 0);
  envScene.add(kick);

  // Soft white-mint desk bounce from directly underneath
  const floorGeo = new THREE.PlaneGeometry(18, 12);
  const floorMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.45, 0.92, 0.66) });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.position.set(0, -6.5, 1.6);
  floor.lookAt(0, 0, 0);
  envScene.add(floor);

  // Soft ambient fill behind-left so shadows retain rich emerald tone (never pure black)
  const ambGeo = new THREE.PlaneGeometry(14, 10);
  const ambMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.72, 0.62) });
  const amb = new THREE.Mesh(ambGeo, ambMat);
  amb.position.set(-2.5, 3.8, -5.5);
  amb.lookAt(0, 0, 0);
  envScene.add(amb);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envTarget = pmrem.fromScene(envScene, 0.045);

  skyGeo.dispose();
  skyMat.dispose();
  winGeo.dispose();
  winMat.dispose();
  kickGeo.dispose();
  kickMat.dispose();
  floorGeo.dispose();
  floorMat.dispose();
  ambGeo.dispose();
  ambMat.dispose();

  return { envTarget, pmrem };
}

/**
 * Single continuous Robots Guild emerald albedo texture (#0f8a44 -> #0a6e35),
 * lightly ACES-compensated so rendered pixels sit squarely on the brand hue.
 */
function createContinuousEmeraldMap(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "#1ba355");
  grad.addColorStop(0.4, "#13944a");
  grad.addColorStop(0.78, "#0d7d3d");
  grad.addColorStop(1, "#096631");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Ultra-subtle organic pigment variation across the whole molded piece
  const rand = createSeededRandom(5150);
  for (let i = 0; i < 6000; i += 1) {
    const x = rand() * w;
    const y = rand() * h;
    ctx.fillStyle = rand() > 0.5 ? "rgba(255,255,255,0.014)" : "rgba(0,0,0,0.018)";
    ctx.fillRect(x, y, 2, 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Continuous bead-blasted anodized/ceramic satin micro-grain across 100% of the body
 * (no sticker patch, no seams, uniform tactile feel you can almost touch!).
 */
function createBeadBlastMicroTextures(): {
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const nCanvas = document.createElement("canvas");
  nCanvas.width = size;
  nCanvas.height = size;
  const nCtx = nCanvas.getContext("2d")!;
  const nImg = nCtx.createImageData(size, size);

  const rCanvas = document.createElement("canvas");
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext("2d")!;
  const rImg = rCtx.createImageData(size, size);

  const rand = createSeededRandom(7733);
  const heights = new Float32Array(size * size);
  for (let i = 0; i < heights.length; i += 1) {
    heights[i] = rand();
  }

  for (let y = 0; y < size; y += 1) {
    const yNext = (y + 1) % size;
    for (let x = 0; x < size; x += 1) {
      const xNext = (x + 1) % size;
      const h0 = heights[y * size + x]!;
      const dx = (heights[y * size + xNext]! - h0) * 0.28;
      const dy = (heights[yNext * size + x]! - h0) * 0.28;
      const len = Math.hypot(dx, dy, 1);

      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      // Satin ceramic roughness ~0.34..0.46 (calm tactile finish, soft chamfer sheen)
      const rv = 88 + Math.floor(h0 * 30);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const normalMap = new THREE.CanvasTexture(nCanvas);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(3, 1);
  normalMap.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(3, 1);
  roughnessMap.anisotropy = 4;

  return { normalMap, roughnessMap };
}

/**
 * Grounded two-stage physical desk shadow: tight crisp dark-emerald contact line
 * directly touching the base footprint + soft diffused downward cast shadow.
 */
function createGroundedShadowTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, w, h);

  // Broad soft ambient emerald-tinted bounce strictly inside canvas margins
  ctx.save();
  ctx.translate(w / 2, h * 0.57);
  ctx.scale(1, 0.42);
  const spread = ctx.createRadialGradient(0, 0, 16, 0, 0, 196);
  spread.addColorStop(0, "rgba(15, 138, 68, 0.24)");
  spread.addColorStop(0.5, "rgba(10, 100, 48, 0.1)");
  spread.addColorStop(1, "rgba(10, 100, 48, 0)");
  ctx.fillStyle = spread;
  ctx.beginPath();
  ctx.arc(0, 0, 196, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Soft directional downward cast shadow from overhead key light
  ctx.save();
  ctx.filter = "blur(12px)";
  ctx.fillStyle = "rgba(8, 36, 20, 0.30)";
  ctx.beginPath();
  ctx.roundRect(w * 0.165, h * 0.34, w * 0.67, h * 0.32, 30);
  ctx.fill();
  ctx.restore();

  // Tight physical contact occlusion directly where keycap meets paper
  ctx.save();
  ctx.filter = "blur(3.5px)";
  ctx.fillStyle = "rgba(4, 24, 12, 0.52)";
  ctx.beginPath();
  ctx.roundRect(w * 0.185, h * 0.345, w * 0.63, h * 0.28, 26);
  ctx.fill();
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Gentle continuous draft taper: wider grounded base flowing organically upward.
 */
function taperKeycapGeometry(geometry: THREE.BufferGeometry, halfDepth: number): void {
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, (halfDepth - z) / (halfDepth * 2)));
    pos.setX(i, pos.getX(i) * (1 + t * 0.036));
    pos.setY(i, pos.getY(i) * (1 + t * 0.062));
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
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
    ctx.strokeStyle = "rgba(4, 42, 20, 0.55)";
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

    // Tight crisp recessed laser-etch edge shadow
    ctx.fillStyle = "rgba(3, 38, 18, 0.62)";
    ctx.fillText(ch, cx, cy + 4);

    // Pure matte double-shot ivory legend
    ctx.fillStyle = "rgba(251, 255, 253, 0.99)";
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
  renderer.toneMappingExposure = 0.98;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  // Calm ~8 deg desk-level angle so the button feels solidly seated with physical weight
  const camera = new THREE.PerspectiveCamera(24, CANVAS_W / CANVAS_H, 0.1, 30);
  const baseCamPos = new THREE.Vector3(0, -0.82, 5.75);
  camera.position.copy(baseCamPos);
  camera.lookAt(0, -0.02, -0.02);

  const { envTarget, pmrem } = createStudioEnv(renderer);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.56;

  // Soft diffused studio key + subtle side fill + delicate rim light
  const keyLight = new THREE.DirectionalLight(0xfffef9, 1.35);
  keyLight.position.set(3.8, 5.4, 4.4);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xe6f8ee, 0.42);
  fillLight.position.set(-4.6, -0.2, 3.0);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xd2ffe6, 0.65);
  rimLight.position.set(-1.5, 4.4, -3.5);
  scene.add(rimLight);

  const emeraldBounce = new THREE.PointLight(0x1bd46a, 0.12, 3.2, 2);
  emeraldBounce.position.set(0, -0.25, -0.2);
  scene.add(emeraldBounce);

  const enamelMap = createContinuousEmeraldMap();
  const grainTex = createBeadBlastMicroTextures();
  const shadowTex = createGroundedShadowTexture();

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

  // 1. Tight grounded contact shadow directly beneath the resting base (zero floating look!)
  const shadowGeo = new THREE.PlaneGeometry(4.95, 2.45);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.96,
  });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.position.set(0, -0.095, -0.265);
  root.add(shadowMesh);

  // 2. Single continuous unibody satin-emerald keycap (ZERO oval patch, ZERO seam wire, ZERO toy LED!)
  const keycapGroup = new THREE.Group();
  root.add(keycapGroup);

  const CAP_DEPTH = 0.5;
  const capGeo = new RoundedBoxGeometry(3.26, 0.78, CAP_DEPTH, 20, 0.16);
  taperKeycapGeometry(capGeo, CAP_DEPTH / 2);

  const capMat = new THREE.MeshPhysicalMaterial({
    map: enamelMap,
    color: 0xffffff,
    metalness: 0.05,
    roughness: 1,
    roughnessMap: grainTex.roughnessMap,
    normalMap: grainTex.normalMap,
    normalScale: new THREE.Vector2(0.18, 0.18),
    clearcoat: 0.24,
    clearcoatRoughness: 0.26,
    reflectivity: 0.62,
    emissive: new THREE.Color(0x0f8a44),
    emissiveIntensity: 0.08,
    envMapIntensity: 0.52,
  });
  const capMesh = new THREE.Mesh(capGeo, capMat);
  keycapGroup.add(capMesh);

  // 3. Razor-sharp double-shot ivory legend resting cleanly on the continuous top face
  const legendGeo = new THREE.PlaneGeometry(2.68, 0.62);
  const legendMat = new THREE.MeshBasicMaterial({
    map: legendTex,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const legendMesh = new THREE.Mesh(legendGeo, legendMat);
  legendMesh.position.set(0, 0, CAP_DEPTH / 2 + 0.004);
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
  let pulse = 0;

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

  const REST_Z = 0.01;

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
      ? -0.17
      : isLoading
        ? -0.115
        : isHovered && !isDisabled
          ? 0.038
          : 0;

    const tiltXTarget = isHovered && !isPressed && !isDisabled ? -pointerNy * 0.145 : 0;
    const tiltYTarget = isHovered && !isPressed && !isDisabled ? pointerNx * 0.165 : 0;

    [travel, travelVel] = stepSpring(travel, travelVel, travelTarget, 480, 25, dt);
    [tiltX, tiltXVel] = stepSpring(tiltX, tiltXVel, tiltXTarget, 220, 22, dt);
    [tiltY, tiltYVel] = stepSpring(tiltY, tiltYVel, tiltYTarget, 220, 22, dt);

    const targetCamX = isHovered ? pointerNx * 0.25 : 0;
    const targetCamY = isHovered ? -pointerNy * 0.12 : 0;
    camX += (targetCamX - camX) * Math.min(1, dt * 8);
    camY += (targetCamY - camY) * Math.min(1, dt * 8);

    pulse = Math.max(0, pulse - dt * 2.2);
    const loadingBreath = isLoading ? 0.12 + Math.sin(now * 0.0052) * 0.08 : 0;
    const pressEnergy = Math.max(0, -travel / 0.17);

    keycapGroup.position.z = REST_Z + travel;
    keycapGroup.rotation.x = tiltX;
    keycapGroup.rotation.y = tiltY;

    // Physical contact shadow tightens right underneath on press and softens subtly on lift
    const liftRatio = Math.max(0, Math.min(1, travel / 0.038));
    shadowMesh.scale.set(1 + liftRatio * 0.028 + pressEnergy * 0.02, 1 + liftRatio * 0.02, 1);
    shadowMesh.position.y = -0.095 + pressEnergy * 0.025;
    shadowMat.opacity = 0.96 - liftRatio * 0.1 + pressEnergy * 0.04;

    emeraldBounce.intensity = 0.12 + pressEnergy * 1.4 + pulse * 1.2 + loadingBreath * 4;
    capMat.emissiveIntensity = 0.08 + pressEnergy * 0.08 + loadingBreath;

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
      pulse < 0.01 &&
      Math.abs(travel - travelTarget) < 0.0007 &&
      Math.abs(travelVel) < 0.002 &&
      Math.abs(tiltX - tiltXTarget) < 0.0007 &&
      Math.abs(tiltY - tiltYTarget) < 0.0007 &&
      Math.abs(camX - targetCamX) < 0.001 &&
      Math.abs(camY - targetCamY) < 0.001;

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
        pulse = 1.0;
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
      pulse = 1.0;
      travelVel -= 2.5;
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
      legendGeo.dispose();
      legendMat.dispose();
      enamelMap.dispose();
      grainTex.normalMap.dispose();
      grainTex.roughnessMap.dispose();
      shadowTex.dispose();
      legendTex.dispose();
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
