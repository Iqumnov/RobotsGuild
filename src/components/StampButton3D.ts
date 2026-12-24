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

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

/**
 * Rich multi-stop emerald enamel albedo texture so vertical sides and top shoulders
 * carry deep jewel-toned optical depth without washing out under studio lights.
 */
function createEmeraldEnamelMap(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "#128a44");
  grad.addColorStop(0.38, "#0b7539");
  grad.addColorStop(0.78, "#06592a");
  grad.addColorStop(1, "#04401e");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle deep emerald inner richness (no milky wash!)
  const core = ctx.createRadialGradient(w * 0.5, h * 0.48, 12, w * 0.5, h * 0.48, w * 0.52);
  core.addColorStop(0, "rgba(38, 196, 102, 0.14)");
  core.addColorStop(0.65, "rgba(12, 128, 62, 0.04)");
  core.addColorStop(1, "rgba(4, 52, 24, 0)");
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, w, h);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Fine isotropic satin-ceramic / anodized-resin micro-grain so specular light
 * rolls organically across the sculpted shoulders instead of looking like CG plastic.
 */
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

  const rand = createSeededRandom(2026);
  for (let i = 0; i < size * size; i += 1) {
    const n = rand();
    // Calibrated silky satin finish (~0.30..0.46 roughness) — deep jewel face, crisp rim gleams
    const rv = 78 + Math.floor(n * 40);
    const bv = 104 + Math.floor(n * 48);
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
  roughnessMap.repeat.set(3, 1.4);

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(3, 1.4);

  return { roughnessMap, bumpMap };
}

/**
 * Colored translucent caustic shadow strictly bounded inside the canvas margins
 * (zero horizontal edge clipping!).
 */
function createCausticShadowTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, w, h);

  // Soft wide emerald caustic pool cast by translucent tinted acrylic/glass
  ctx.save();
  ctx.translate(w / 2, h * 0.54);
  ctx.scale(1, 0.43);
  const caustic = ctx.createRadialGradient(0, 0, 20, 0, 0, 196);
  caustic.addColorStop(0, "rgba(22, 178, 86, 0.34)");
  caustic.addColorStop(0.42, "rgba(15, 138, 68, 0.16)");
  caustic.addColorStop(0.75, "rgba(15, 138, 68, 0.05)");
  caustic.addColorStop(1, "rgba(15, 138, 68, 0)");
  ctx.fillStyle = caustic;
  ctx.beginPath();
  ctx.arc(0, 0, 196, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Mid soft forest-green tinted drop shadow (no muddy pure black!)
  ctx.save();
  ctx.filter = "blur(14px)";
  ctx.fillStyle = "rgba(4, 52, 24, 0.28)";
  ctx.beginPath();
  ctx.roundRect(w * 0.16, h * 0.33, w * 0.68, h * 0.35, 34);
  ctx.fill();
  ctx.restore();

  // Tight physical contact occlusion directly underneath the tapered base skirt
  ctx.save();
  ctx.filter = "blur(4.5px)";
  ctx.fillStyle = "rgba(3, 36, 17, 0.42)";
  ctx.beginPath();
  ctx.roundRect(w * 0.19, h * 0.34, w * 0.62, h * 0.3, 28);
  ctx.fill();
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Gives the keycap a real hardware draft angle: wider grounded base, gracefully
 * tapered shoulders toward the top face, like a sculptural SA/Braun desk switch.
 */
function taperKeycapGeometry(geometry: THREE.BufferGeometry, halfDepth: number): void {
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const z = pos.getZ(i);
    // t = 0 at top face (+halfDepth), t = 1 at bottom base (-halfDepth)
    const t = Math.max(0, Math.min(1, (halfDepth - z) / (halfDepth * 2)));
    const flareX = 1 + t * 0.042;
    const flareY = 1 + t * 0.068;
    pos.setX(i, pos.getX(i) * flareX);
    pos.setY(i, pos.getY(i) * flareY);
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
  ctx.font = '600 92px "Poppins", "Onest", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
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
    ctx.strokeStyle = "rgba(3, 38, 18, 0.55)";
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

    // Subtle recessed engraved dark shadow
    ctx.fillStyle = "rgba(2, 34, 15, 0.68)";
    ctx.fillText(ch, cx, cy + 5);

    // Crisp double-shot white-ivory legend
    ctx.fillStyle = "rgba(251, 255, 253, 0.99)";
    ctx.fillText(ch, cx, cy);

    cursorX += cw + letterSpacingPx;
  }
}

function makeRoundedRimShape(w: number, h: number, r: number): THREE.Shape {
  const hw = w / 2;
  const hh = h / 2;
  const cr = Math.min(r, hw, hh);
  const s = new THREE.Shape();
  s.moveTo(-hw + cr, -hh);
  s.lineTo(hw - cr, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  s.lineTo(hw, hh - cr);
  s.quadraticCurveTo(hw, hh, hw - cr, hh);
  s.lineTo(-hw + cr, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  s.lineTo(-hw, -hh + cr);
  s.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  return s;
}

function makeRoundedRimPath(w: number, h: number, r: number): THREE.Path {
  const hw = w / 2;
  const hh = h / 2;
  const cr = Math.min(r, hw, hh);
  const p = new THREE.Path();
  p.moveTo(-hw + cr, -hh);
  p.lineTo(hw - cr, -hh);
  p.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  p.lineTo(hw, hh - cr);
  p.quadraticCurveTo(hw, hh, hw - cr, hh);
  p.lineTo(-hw + cr, hh);
  p.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  p.lineTo(-hw, -hh + cr);
  p.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  return p;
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
  renderer.toneMappingExposure = 0.96;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  // Grounded close-up hero angle revealing the tapered emerald front wall & beveled shoulders
  const camera = new THREE.PerspectiveCamera(25, CANVAS_W / CANVAS_H, 0.1, 30);
  const baseCamPos = new THREE.Vector3(0, -1.16, 5.5);
  camera.position.copy(baseCamPos);
  camera.lookAt(0, -0.02, -0.02);

  // Calibrated softbox studio reflections (grazing highlights on rounded bevels, zero center washout)
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envTarget = pmrem.fromScene(roomEnv, 0.06);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.26;
  roomEnv.dispose();

  // Raking studio 3-point lighting + bottom emerald caustic glow
  const keyLight = new THREE.DirectionalLight(0xfffef8, 1.48);
  keyLight.position.set(5.2, 4.8, 3.3);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xdff8ea, 0.34);
  fillLight.position.set(-4.4, -0.4, 3.0);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xbfffe0, 0.78);
  rimLight.position.set(-1.5, 4.2, -3.4);
  scene.add(rimLight);

  const causticLight = new THREE.PointLight(0x2ff58a, 0.35, 3.4, 2);
  causticLight.position.set(0, -0.15, -0.22);
  scene.add(causticLight);

  // Procedural PBR maps
  const enamelMap = createEmeraldEnamelMap();
  const grainTex = createMicroGrainTextures();
  const shadowTex = createCausticShadowTexture();

  // High-DPI laser-etched legend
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

  // 1. Colored translucent emerald caustic shadow resting directly on the white page (NO outer frame!)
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

  // 2. Thin soft caustic glow tucked seamlessly beneath the monolith (zero visible edge step!)
  const rimShape = makeRoundedRimShape(3.38, 0.86, 0.22);
  const rimHole = makeRoundedRimPath(3.0, 0.56, 0.14);
  rimShape.holes.push(rimHole);
  const rimGeo = new THREE.ShapeGeometry(rimShape, 24);
  const rimMat = new THREE.MeshBasicMaterial({
    color: 0x34f088,
    transparent: true,
    opacity: 0.14,
  });
  const rimMesh = new THREE.Mesh(rimGeo, rimMat);
  rimMesh.position.set(0, -0.02, -0.25);
  root.add(rimMesh);

  // 3. Seamless unibody sculpted emerald monolith (ZERO stepped foot tray, ZERO white bezel!)
  const keycapGroup = new THREE.Group();
  root.add(keycapGroup);

  const CAP_DEPTH = 0.52;
  const capGeo = new RoundedBoxGeometry(3.26, 0.78, CAP_DEPTH, 16, 0.16);
  taperKeycapGeometry(capGeo, CAP_DEPTH / 2);

  const capMat = new THREE.MeshPhysicalMaterial({
    map: enamelMap,
    color: 0xffffff,
    metalness: 0.05,
    roughness: 1,
    roughnessMap: grainTex.roughnessMap,
    bumpMap: grainTex.bumpMap,
    bumpScale: 0.0045,
    clearcoat: 0.18,
    clearcoatRoughness: 0.34,
    reflectivity: 0.48,
    sheen: 0.0,
    emissive: new THREE.Color(0x04381a),
    emissiveIntensity: 0.16,
    envMapIntensity: 0.22,
  });
  const capMesh = new THREE.Mesh(capGeo, capMat);
  keycapGroup.add(capMesh);

  // 4. Razor-sharp double-shot white-ivory legend sitting flush above flat top face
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
  let glow = 0.18;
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

    // Real physical travel straight down into the desk shadow on stamp press
    const travelTarget = isPressed
      ? -0.2
      : isLoading
        ? -0.13
        : isHovered && !isDisabled
          ? 0.045
          : 0;

    const tiltXTarget = isHovered && !isPressed && !isDisabled ? -pointerNy * 0.16 : 0;
    const tiltYTarget = isHovered && !isPressed && !isDisabled ? pointerNx * 0.18 : 0;

    [travel, travelVel] = stepSpring(travel, travelVel, travelTarget, 450, 25, dt);
    [tiltX, tiltXVel] = stepSpring(tiltX, tiltXVel, tiltXTarget, 210, 21, dt);
    [tiltY, tiltYVel] = stepSpring(tiltY, tiltYVel, tiltYTarget, 210, 21, dt);

    const targetCamX = isHovered ? pointerNx * 0.28 : 0;
    const targetCamY = isHovered ? -pointerNy * 0.14 : 0;
    camX += (targetCamX - camX) * Math.min(1, dt * 8);
    camY += (targetCamY - camY) * Math.min(1, dt * 8);

    glowTargetPulse = Math.max(0, glowTargetPulse - dt * 2.1);
    const loadingBreath = isLoading ? 0.54 + Math.sin(now * 0.0055) * 0.3 : 0;
    const targetGlow = Math.max(
      isPressed ? 0.92 : isHovered && !isDisabled ? 0.36 : 0.18,
      loadingBreath,
      glowTargetPulse,
    );
    glow += (targetGlow - glow) * Math.min(1, dt * 11);

    keycapGroup.position.z = REST_Z + travel;
    keycapGroup.rotation.x = tiltX;
    keycapGroup.rotation.y = tiltY;

    // Dynamic contact shadow tightens & blooms outward with emerald caustic light on press!
    const pressRatio = Math.max(0, Math.min(1, -travel / 0.2));
    const liftRatio = Math.max(0, Math.min(1, travel / 0.045));
    const shadowScale = 1 + pressRatio * 0.045 + liftRatio * 0.03;
    shadowMesh.scale.set(shadowScale, shadowScale, 1);
    shadowMesh.position.y = -0.14 + pressRatio * 0.055;
    shadowMat.opacity = 0.94 - liftRatio * 0.1 + pressRatio * 0.06;

    rimMat.opacity = glow;
    rimMesh.scale.set(1 + pressRatio * 0.03, 1 + pressRatio * 0.04, 1);
    causticLight.intensity = 0.3 + glow * 2.6;
    capMat.emissiveIntensity = 0.14 + glow * 0.28;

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
      travelVel -= 2.4;
      wake();
    },
    dispose() {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      shadowGeo.dispose();
      shadowMat.dispose();
      rimGeo.dispose();
      rimMat.dispose();
      capGeo.dispose();
      capMat.dispose();
      legendGeo.dispose();
      legendMat.dispose();
      enamelMap.dispose();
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
