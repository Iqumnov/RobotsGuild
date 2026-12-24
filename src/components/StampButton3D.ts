import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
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

function makeRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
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
  return shape;
}

function makeRoundedRectPath(width: number, height: number, radius: number): THREE.Path {
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw, hh);
  const path = new THREE.Path();
  path.moveTo(-hw + r, -hh);
  path.lineTo(hw - r, -hh);
  path.quadraticCurveTo(hw, -hh, hw, -hh + r);
  path.lineTo(hw, hh - r);
  path.quadraticCurveTo(hw, hh, hw - r, hh);
  path.lineTo(-hw + r, hh);
  path.quadraticCurveTo(-hw, hh, -hw, hh - r);
  path.lineTo(-hw, -hh + r);
  path.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return path;
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function createBrushedAluminumTextures(): {
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext("2d")!;

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext("2d")!;

  rCtx.fillStyle = "rgb(88,88,88)";
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = "rgb(128,128,128)";
  bCtx.fillRect(0, 0, size, size);

  const rand = createSeededRandom(4242);
  // Crisp horizontal CNC brushing bands
  for (let y = 0; y < size; y += 1) {
    const shade = 56 + Math.floor(rand() * 64); // roughness ~0.22..0.47
    const bump = 96 + Math.floor(rand() * 64);
    rCtx.fillStyle = `rgba(${shade},${shade},${shade},0.72)`;
    rCtx.fillRect(0, y, size, 1);
    bCtx.fillStyle = `rgba(${bump},${bump},${bump},0.72)`;
    bCtx.fillRect(0, y, size, 1);
  }
  // Fine elongated machining streaks
  for (let i = 0; i < 950; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 45 + rand() * 190;
    const bright = rand() > 0.5 ? 128 : 42;
    rCtx.fillStyle = `rgba(${bright},${bright},${bright},0.34)`;
    rCtx.fillRect(x, y, len, 1);
    const bb = bright > 80 ? 185 : 70;
    bCtx.fillStyle = `rgba(${bb},${bb},${bb},0.32)`;
    bCtx.fillRect(x, y, len, 1);
  }

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 1);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 1);

  return { roughnessMap, bumpMap };
}

function createMicroGrainTextures(): {
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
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

  const rand = createSeededRandom(1337);
  for (let i = 0; i < size * size; i += 1) {
    const n = rand();
    // Calibrated silky satin-ceramic roughness (~0.28..0.44) so specular never blows out to white
    const rv = 72 + Math.floor(n * 42);
    const bv = 102 + Math.floor(n * 52);
    const idx = i * 4;
    rImg.data[idx] = rv;
    rImg.data[idx + 1] = rv;
    rImg.data[idx + 2] = rv;
    rImg.data[idx + 3] = 255;

    bImg.data[idx] = bv;
    bImg.data[idx + 1] = bv;
    bImg.data[idx + 2] = bv;
    bImg.data[idx + 3] = 255;
  }
  rCtx.putImageData(rImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(3, 1.2);

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(3, 1.2);

  return { roughnessMap, bumpMap };
}

function createFloorShadowTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, w, h);

  // Elliptical emerald bounce glow strictly bounded inside canvas margins (zero edge clipping!)
  ctx.save();
  ctx.translate(w / 2, h * 0.56);
  ctx.scale(1, 0.44);
  const bounce = ctx.createRadialGradient(0, 0, 18, 0, 0, 198);
  bounce.addColorStop(0, "rgba(15, 138, 68, 0.24)");
  bounce.addColorStop(0.55, "rgba(15, 138, 68, 0.09)");
  bounce.addColorStop(1, "rgba(15, 138, 68, 0)");
  ctx.fillStyle = bounce;
  ctx.beginPath();
  ctx.arc(0, 0, 198, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Mid soft directional shadow under aluminum chassis (stays well inside bounds)
  ctx.save();
  ctx.filter = "blur(14px)";
  ctx.fillStyle = "rgba(19, 22, 40, 0.26)";
  ctx.beginPath();
  ctx.roundRect(w * 0.16, h * 0.34, w * 0.68, h * 0.34, 30);
  ctx.fill();
  ctx.restore();

  // Tight contact occlusion directly under the housing footprint
  ctx.save();
  ctx.filter = "blur(5px)";
  ctx.fillStyle = "rgba(10, 14, 26, 0.42)";
  ctx.beginPath();
  ctx.roundRect(w * 0.18, h * 0.33, w * 0.64, h * 0.32, 24);
  ctx.fill();
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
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
  ctx.font = '600 90px "Poppins", "Onest", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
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
    ctx.strokeStyle = "rgba(3, 36, 18, 0.55)";
    ctx.lineWidth = 11;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(0, 3, spinnerRadius, 0, Math.PI * 1.45);
    ctx.stroke();

    ctx.strokeStyle = "rgba(248, 255, 251, 0.98)";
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

    // Crisp recessed laser-etched dark bottom shadow
    ctx.fillStyle = "rgba(3, 36, 17, 0.65)";
    ctx.fillText(ch, cx, cy + 5);

    // Double-shot matte-white legend
    ctx.fillStyle = "rgba(250, 255, 252, 0.99)";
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
  renderer.toneMappingExposure = 0.94;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  // Grounded three-quarter studio product-photography angle (no steep upward glare!)
  const camera = new THREE.PerspectiveCamera(25, CANVAS_W / CANVAS_H, 0.1, 30);
  const baseCamPos = new THREE.Vector3(0, -1.02, 5.95);
  camera.position.copy(baseCamPos);
  camera.lookAt(0, -0.02, -0.04);

  // Calibrated procedural studio softbox reflections (kept moderate so colors stay rich & saturated!)
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envTarget = pmrem.fromScene(roomEnv, 0.055);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.58;
  roomEnv.dispose();

  // Studio 3-point lighting rig (raking key + cool rim + subtle emerald cavity LED)
  const keyLight = new THREE.DirectionalLight(0xfffdf8, 1.55);
  keyLight.position.set(5.2, 4.8, 3.4);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xeef6f2, 0.36);
  fillLight.position.set(-4.2, -0.6, 3.2);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xcfe4ff, 0.62);
  rimLight.position.set(-1.8, 3.9, -3.6);
  scene.add(rimLight);

  const cavityBounceLight = new THREE.PointLight(0x2ff58a, 0.2, 3.6, 2);
  cavityBounceLight.position.set(0, 0, -0.04);
  scene.add(cavityBounceLight);

  // Procedural PBR textures
  const alumTex = createBrushedAluminumTextures();
  const grainTex = createMicroGrainTextures();
  const floorShadowTex = createFloorShadowTexture();

  // High-DPI legend canvas texture
  const legendCanvas = document.createElement("canvas");
  legendCanvas.width = 1024;
  legendCanvas.height = 256;
  let currentLabel = initialLabel;
  renderLegendToCanvas(legendCanvas, currentLabel, null);
  const legendTex = new THREE.CanvasTexture(legendCanvas);
  legendTex.colorSpace = THREE.SRGBColorSpace;
  legendTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // Root hardware assembly
  const root = new THREE.Group();
  scene.add(root);

  // 1. Contact occlusion + bounded elliptical emerald bounce plane underneath plinth
  const shadowGeo = new THREE.PlaneGeometry(4.9, 2.45);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: floorShadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.95,
  });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.position.set(0, -0.08, -0.28);
  root.add(shadowMesh);

  // 2. Outer CNC machined anodized aluminum bezel (cooler silver titanium pops cleanly off #FFFFFF!)
  const chassisShape = makeRoundedRectShape(3.68, 1.18, 0.28);
  const cavityHole = makeRoundedRectPath(3.3, 0.82, 0.17);
  chassisShape.holes.push(cavityHole);

  const bezelGeo = new THREE.ExtrudeGeometry(chassisShape, {
    depth: 0.28,
    bevelEnabled: true,
    bevelThickness: 0.055,
    bevelSize: 0.055,
    bevelSegments: 8,
    curveSegments: 24,
  });
  bezelGeo.center();

  const bezelMat = new THREE.MeshPhysicalMaterial({
    color: 0xbac3d0,
    metalness: 0.88,
    roughness: 1,
    roughnessMap: alumTex.roughnessMap,
    bumpMap: alumTex.bumpMap,
    bumpScale: 0.016,
    clearcoat: 0.2,
    clearcoatRoughness: 0.28,
    envMapIntensity: 0.95,
  });
  const bezelMesh = new THREE.Mesh(bezelGeo, bezelMat);
  bezelMesh.position.set(0, 0, -0.06);
  root.add(bezelMesh);

  // 3. Dark anodized milled floor liner inside cavity
  const floorGeo = new RoundedBoxGeometry(3.36, 0.88, 0.06, 4, 0.03);
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x050c08,
    metalness: 0.35,
    roughness: 0.65,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.set(0, 0, -0.21);
  root.add(floorMesh);

  // 4. Recessed perimeter LED seam light ring (subtle at rest, flares on press, breathes while loading)
  const ringShape = makeRoundedRectShape(3.32, 0.84, 0.18);
  const ringHole = makeRoundedRectPath(3.16, 0.68, 0.13);
  ringShape.holes.push(ringHole);
  const ringGeo = new THREE.ShapeGeometry(ringShape, 20);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x3ef593,
    transparent: true,
    opacity: 0.16,
  });
  const ringMesh = new THREE.Mesh(ringGeo, ringMat);
  ringMesh.position.set(0, 0, -0.08);
  root.add(ringMesh);

  // 5. Keycap assembly (moves along Z on spring-damper physics)
  const keycapGroup = new THREE.Group();
  root.add(keycapGroup);

  const CAP_DEPTH = 0.46;
  const capGeo = new RoundedBoxGeometry(3.16, 0.7, CAP_DEPTH, 12, 0.115);

  const capMat = new THREE.MeshPhysicalMaterial({
    color: 0x077838,
    metalness: 0.05,
    roughness: 1,
    roughnessMap: grainTex.roughnessMap,
    bumpMap: grainTex.bumpMap,
    bumpScale: 0.007,
    clearcoat: 0.26,
    clearcoatRoughness: 0.24,
    reflectivity: 0.55,
    sheen: 0.06,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color(0x2cd877),
    emissive: new THREE.Color(0x043519),
    emissiveIntensity: 0.16,
    envMapIntensity: 0.34,
  });
  const capMesh = new THREE.Mesh(capGeo, capMat);
  keycapGroup.add(capMesh);

  // Darker machined collar skirt anchored inside the cavity for crisp edge shadow
  const collarGeo = new RoundedBoxGeometry(3.2, 0.74, 0.1, 4, 0.04);
  const collarMat = new THREE.MeshStandardMaterial({
    color: 0x043a1c,
    metalness: 0.14,
    roughness: 0.46,
  });
  const collarMesh = new THREE.Mesh(collarGeo, collarMat);
  collarMesh.position.set(0, 0, -0.2);
  keycapGroup.add(collarMesh);

  // 6. Flat crisp laser-etched legend plane sitting flush in front of cap face (+0.003 clearance!)
  // Using un-clearcoated MeshStandardMaterial so white letters stay razor-sharp & never wash out.
  const legendGeo = new THREE.PlaneGeometry(2.74, 0.64);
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
  let glow = 0.16;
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

  const REST_Z = 0.065;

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
      ? -0.22
      : isLoading
        ? -0.145
        : isHovered && !isDisabled
          ? 0.032
          : 0;

    const tiltXTarget = isHovered && !isPressed && !isDisabled ? -pointerNy * 0.13 : 0;
    const tiltYTarget = isHovered && !isPressed && !isDisabled ? pointerNx * 0.15 : 0;

    [travel, travelVel] = stepSpring(travel, travelVel, travelTarget, 460, 26, dt);
    [tiltX, tiltXVel] = stepSpring(tiltX, tiltXVel, tiltXTarget, 220, 22, dt);
    [tiltY, tiltYVel] = stepSpring(tiltY, tiltYVel, tiltYTarget, 220, 22, dt);

    const targetCamX = isHovered ? pointerNx * 0.24 : 0;
    const targetCamY = isHovered ? -pointerNy * 0.11 : 0;
    camX += (targetCamX - camX) * Math.min(1, dt * 8);
    camY += (targetCamY - camY) * Math.min(1, dt * 8);

    glowTargetPulse = Math.max(0, glowTargetPulse - dt * 2.2);
    const loadingBreath = isLoading ? 0.52 + Math.sin(now * 0.0055) * 0.28 : 0;
    const targetGlow = Math.max(
      isPressed ? 0.92 : isHovered && !isDisabled ? 0.34 : 0.16,
      loadingBreath,
      glowTargetPulse,
    );
    glow += (targetGlow - glow) * Math.min(1, dt * 11);

    keycapGroup.position.z = REST_Z + travel;
    keycapGroup.rotation.x = tiltX;
    keycapGroup.rotation.y = tiltY;

    root.rotation.x = tiltX * 0.2;
    root.rotation.y = tiltY * 0.2;

    camera.position.set(baseCamPos.x + camX, baseCamPos.y + camY, baseCamPos.z);
    camera.lookAt(0, -0.02, -0.04);

    ringMat.opacity = glow;
    cavityBounceLight.intensity = 0.2 + glow * 2.1;
    capMat.emissiveIntensity = 0.12 + glow * 0.24;
    shadowMat.opacity = 0.95 - Math.min(0.18, Math.max(0, -travel) * 0.55);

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
      travelVel -= 2.4;
      wake();
    },
    dispose() {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      shadowGeo.dispose();
      shadowMat.dispose();
      bezelGeo.dispose();
      bezelMat.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      capGeo.dispose();
      capMat.dispose();
      collarGeo.dispose();
      collarMat.dispose();
      legendGeo.dispose();
      legendMat.dispose();
      alumTex.roughnessMap.dispose();
      alumTex.bumpMap.dispose();
      grainTex.roughnessMap.dispose();
      grainTex.bumpMap.dispose();
      floorShadowTex.dispose();
      legendTex.dispose();
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
