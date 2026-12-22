import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  DoorClosed,
  DoorOpen,
  Move,
  RotateCcw,
  Ruler,
} from 'lucide-react';
import {
  buildElectricalEnclosureGroup,
  buildOrganizerBoxGroup,
  disposeObject3D,
} from '../cad/geometryBuilder';
import {
  buildManualEditGizmos,
  computeDraggedEquipmentOffsets,
  computeResizedEnclosureParams,
  disposeManualEditGizmos,
  type ManualDragMeta,
} from '../cad/manualEditGizmos';
import { resolveRearDoorConfig } from '../cad/validation';
import type {
  CameraPreset,
  DisplayMode,
  EnclosureParams,
  MaterialFinish,
  MaterialFinishId,
  ModelType,
  OrganizerBoxParams,
  ThemeMode,
} from '../cad/types';
import type { Language, Translations } from '../i18n/translations';

const MM_TO_WORLD = 0.01; // 100 mm = 1.0 Three.js unit

interface CadViewport3DProps {
  lang: Language;
  theme: ThemeMode;
  t: Translations;
  modelType: ModelType;
  boxParams: OrganizerBoxParams;
  enclosureParams: EnclosureParams;
  materialId: MaterialFinishId;
  availableMaterials: MaterialFinish[];
  onMaterialChange: (id: MaterialFinishId) => void;
  displayMode: DisplayMode;
  onDisplayModeChange: (mode: DisplayMode) => void;
  showDimensions: boolean;
  onToggleDimensions: () => void;
  showPreviewHardware: boolean;
  onTogglePreviewHardware: () => void;
  doorAngleDeg: number; // 0..115 degrees
  onDoorAngleChange: (deg: number) => void;
  manualEditMode?: boolean;
  onToggleManualEdit?: () => void;
  onUpdateEnclosureParams?: (next: EnclosureParams) => void;
  focusCameraRequest?: { preset: CameraPreset; seq: number } | null;
  summaryText: string;
  issueCount: number;
  hasErrors: boolean;
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 18, 128, 128, 124);
  grad.addColorStop(0, 'rgba(15, 23, 42, 0.34)');
  grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.14)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

const DIM_LABEL_CANVAS_W = 512;
const DIM_LABEL_CANVAS_H = 128;
const DIM_LABEL_ASPECT = DIM_LABEL_CANVAS_W / DIM_LABEL_CANVAS_H;

function createDimensionLabelSprite(
  text: string,
  theme: ThemeMode,
  scaleFactor: number,
  maxAnisotropy = 4,
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = DIM_LABEL_CANVAS_W;
  canvas.height = DIM_LABEL_CANVAS_H;
  const ctx = canvas.getContext('2d')!;

  const isDark = theme === 'dark';
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Ultra-clean minimalist architectural hairline dimension tag (HiDPI 512x128)
  const padX = 28;
  const padY = 18;
  const rw = canvas.width - padX * 2;
  const rh = canvas.height - padY * 2;
  const r = 18;

  ctx.beginPath();
  ctx.moveTo(padX + r, padY);
  ctx.lineTo(padX + rw - r, padY);
  ctx.quadraticCurveTo(padX + rw, padY, padX + rw, padY + r);
  ctx.lineTo(padX + rw, padY + rh - r);
  ctx.quadraticCurveTo(padX + rw, padY + rh, padX + rw - r, padY + rh);
  ctx.lineTo(padX + r, padY + rh);
  ctx.quadraticCurveTo(padX, padY + rh, padX, padY + rh - r);
  ctx.lineTo(padX, padY + r);
  ctx.quadraticCurveTo(padX, padY, padX + r, padY);
  ctx.closePath();

  ctx.fillStyle = isDark ? 'rgba(17, 20, 27, 0.90)' : 'rgba(255, 255, 255, 0.93)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(20, 23, 31, 0.18)';
  ctx.stroke();

  ctx.font = '700 48px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = isDark ? '#F3F4F6' : '#14171F';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.max(1, Math.min(8, maxAnisotropy));
  tex.needsUpdate = true;

  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.renderOrder = 20;
  sprite.userData.isDimensionLabel = true;
  sprite.userData.aspect = DIM_LABEL_ASPECT;
  sprite.scale.set(0.84 * scaleFactor, (0.84 / DIM_LABEL_ASPECT) * scaleFactor, 1);
  return sprite;
}

function updateDimensionLabelScales(
  guidesGroup: THREE.Group | null,
  camera: THREE.PerspectiveCamera,
): void {
  if (!guidesGroup) return;
  const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
  guidesGroup.traverse((obj) => {
    if (!(obj instanceof THREE.Sprite) || !obj.userData.isDimensionLabel) return;
    const anchor = obj.userData.anchorBase as THREE.Vector3 | undefined;
    const outDir = obj.userData.anchorOutDir as THREE.Vector3 | undefined;
    const outAxis = obj.userData.anchorOutAxis as 'h' | 'w' | undefined;
    const refPos = anchor ?? obj.position;
    const dist = Math.max(0.9, camera.position.distanceTo(refPos));
    const visibleH = 2 * dist * tanHalfFov;
    // Smoothly scale text smaller when zooming out and larger when zooming in,
    // while compensating perspective foreshortening so labels stay crisp & readable at every zoom.
    const screenHeightFrac = THREE.MathUtils.clamp(
      0.044 * Math.pow(7.0 / dist, 0.35),
      0.024,
      0.062,
    );
    const aspect = typeof obj.userData.aspect === 'number' ? obj.userData.aspect : DIM_LABEL_ASPECT;
    const worldH = visibleH * screenHeightFrac;
    const worldW = worldH * aspect;
    obj.scale.set(worldW, worldH, 1);

    if (anchor && outDir) {
      const margin = outAxis === 'w' ? worldW * 0.56 : worldH * 0.72;
      obj.position.copy(anchor).addScaledVector(outDir, margin);
    }
  });
}

function disposeGuidesGroup(group: THREE.Group): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Sprite) {
      obj.material.map?.dispose();
      obj.material.dispose();
    } else if (obj instanceof THREE.Line) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material.dispose();
      }
    }
  });
}

function buildDimensionGuides(
  widthMm: number,
  heightMm: number,
  depthMm: number,
  theme: ThemeMode,
  maxAnisotropy = 4,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'cad_dimension_guides';

  const w = widthMm * MM_TO_WORLD;
  const h = heightMm * MM_TO_WORLD;
  const d = depthMm * MM_TO_WORLD;
  const maxDim = Math.max(w, h, d);
  const offset = Math.max(0.28, maxDim * 0.085);
  const tick = 0.08;
  const labelScale = Math.max(0.75, Math.min(1.45, maxDim * 0.26));

  const lineMat = new THREE.LineBasicMaterial({
    color: theme === 'dark' ? 0x60a5fa : 0x3b6cb7,
    transparent: true,
    opacity: theme === 'dark' ? 0.56 : 0.44,
  });

  const addSegment = (a: [number, number, number], b: [number, number, number]) => {
    const pts = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    group.add(new THREE.Line(geo, lineMat));
  };

  // 1. Width (W) dimension line & numeric label along front base
  const zFront = d / 2 + offset;
  addSegment([-w / 2, 0.012, zFront], [w / 2, 0.012, zFront]);
  addSegment([-w / 2, 0.012, d / 2 + 0.04], [-w / 2, 0.012, zFront + tick]);
  addSegment([w / 2, 0.012, d / 2 + 0.04], [w / 2, 0.012, zFront + tick]);
  const wLabel = createDimensionLabelSprite(
    `W ${Math.round(widthMm)} mm`,
    theme,
    labelScale,
    maxAnisotropy,
  );
  wLabel.userData.anchorBase = new THREE.Vector3(0, 0.04, zFront);
  wLabel.userData.anchorOutDir = new THREE.Vector3(0, 0, 1);
  wLabel.userData.anchorOutAxis = 'h';
  wLabel.position.set(0, 0.04, zFront + 0.14 * labelScale);
  group.add(wLabel);

  // 2. Depth (D) dimension line & numeric label along right base
  const xRight = w / 2 + offset;
  addSegment([xRight, 0.012, -d / 2], [xRight, 0.012, d / 2]);
  addSegment([w / 2 + 0.04, 0.012, -d / 2], [xRight + tick, 0.012, -d / 2]);
  addSegment([w / 2 + 0.04, 0.012, d / 2], [xRight + tick, 0.012, d / 2]);
  const dLabel = createDimensionLabelSprite(
    `D ${Math.round(depthMm)} mm`,
    theme,
    labelScale,
    maxAnisotropy,
  );
  dLabel.userData.anchorBase = new THREE.Vector3(xRight, 0.04, 0);
  dLabel.userData.anchorOutDir = new THREE.Vector3(1, 0, 0);
  dLabel.userData.anchorOutAxis = 'w';
  dLabel.position.set(xRight + 0.18 * labelScale, 0.04, 0);
  group.add(dLabel);

  // 3. Height (H) vertical dimension line & numeric label along front-left corner
  const xLeft = -w / 2 - offset;
  const zLeftCorner = d / 2;
  addSegment([xLeft, 0, zLeftCorner], [xLeft, h, zLeftCorner]);
  addSegment([-w / 2 - 0.04, 0, zLeftCorner], [xLeft - tick, 0, zLeftCorner]);
  addSegment([-w / 2 - 0.04, h, zLeftCorner], [xLeft - tick, h, zLeftCorner]);
  const hLabel = createDimensionLabelSprite(
    `H ${Math.round(heightMm)} mm`,
    theme,
    labelScale,
    maxAnisotropy,
  );
  hLabel.userData.anchorBase = new THREE.Vector3(xLeft, h / 2, zLeftCorner);
  hLabel.userData.anchorOutDir = new THREE.Vector3(-1, 0, 0);
  hLabel.userData.anchorOutAxis = 'w';
  hLabel.position.set(xLeft - 0.16 * labelScale, h / 2, zLeftCorner);
  group.add(hLabel);

  return group;
}

export const CadViewport3D: React.FC<CadViewport3DProps> = ({
  lang,
  theme,
  t,
  modelType,
  boxParams,
  enclosureParams,
  materialId,
  availableMaterials,
  onMaterialChange,
  displayMode,
  onDisplayModeChange,
  showDimensions,
  onToggleDimensions,
  showPreviewHardware,
  onTogglePreviewHardware,
  doorAngleDeg,
  onDoorAngleChange,
  manualEditMode = false,
  onToggleManualEdit,
  onUpdateEnclosureParams,
  focusCameraRequest,
  summaryText,
  issueCount,
  hasErrors,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onBreakpoint = (e: MediaQueryListEvent) => {
      setDockCollapsed(e.matches);
    };
    mq.addEventListener('change', onBreakpoint);
    return () => mq.removeEventListener('change', onBreakpoint);
  }, []);
  const [activeCameraPreset, setActiveCameraPreset] = useState<CameraPreset | null>('iso');
  const [webglError, setWebglError] = useState(false);
  const [dragHud, setDragHud] = useState<string | null>(null);

  const cameraPresets: Array<{ id: CameraPreset; label: string; testId: string }> = [
    { id: 'iso', label: t.camIso, testId: 'cam-iso' },
    { id: 'front', label: t.camFront, testId: 'cam-front' },
    { id: 'rear', label: t.camRear, testId: 'cam-back' },
    { id: 'side', label: t.camSide, testId: 'cam-side' },
    { id: 'top', label: t.camTop, testId: 'cam-top' },
  ];

  const displayModes: Array<{ id: DisplayMode; label: string }> = [
    { id: 'solid_edges', label: t.modeSolidEdges },
    { id: 'solid', label: t.modeSolid },
    { id: 'wireframe', label: t.modeWireframe },
    { id: 'xray', label: t.modeXray },
  ];

  const sceneApiRef = useRef<{
    rebuildModel: () => void;
    rebuildGuides: () => void;
    rebuildManualGizmos: () => void;
    applyDisplayMode: (mode: DisplayMode) => void;
    applyTheme: (nextTheme: ThemeMode) => void;
    setCameraPreset: (preset: CameraPreset) => void;
    setDoorTargetDeg: (deg: number) => void;
  } | null>(null);

  const latestPropsRef = useRef({
    theme,
    modelType,
    boxParams,
    enclosureParams,
    materialId,
    displayMode,
    showDimensions,
    showPreviewHardware,
    doorAngleDeg,
    manualEditMode,
    onUpdateEnclosureParams,
  });
  latestPropsRef.current = {
    theme,
    modelType,
    boxParams,
    enclosureParams,
    materialId,
    displayMode,
    showDimensions,
    showPreviewHardware,
    doorAngleDeg,
    manualEditMode,
    onUpdateEnclosureParams,
  };

  const syncedPropsRef = useRef<
    (typeof latestPropsRef.current & { cameraModelType: ModelType }) | null
  >(null);

  // Mount Three.js WebGLRenderer & Scene ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const initW = Math.max(container.clientWidth, 320);
    const initH = Math.max(container.clientHeight, 320);
    renderer.setSize(initW, initH, false);

    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError(true);
    };
    const handleContextRestored = () => {
      setWebglError(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xeaeef3);
    scene.fog = new THREE.Fog(0xeaeef3, 18, 46);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnvironment = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnvironment, 0.04);
    roomEnvironment.dispose();
    scene.environment = envRT.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(36, initW / initH, 0.25, 80);
    camera.position.set(5.8, 4.3, 6.8);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.minDistance = 1.2;
    controls.maxDistance = 28;
    controls.maxPolarAngle = Math.PI * 0.92;
    controls.target.set(0, 1.35, 0);
    controls.update();

    const hemiLight = new THREE.HemisphereLight(0xdce8ff, 0x9aa4b2, 0.92);
    hemiLight.position.set(0, 14, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff6ea, 1.85);
    keyLight.position.set(6.5, 9.5, 7.5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 26;
    keyLight.shadow.camera.left = -5.5;
    keyLight.shadow.camera.right = 5.5;
    keyLight.shadow.camera.top = 5.5;
    keyLight.shadow.camera.bottom = -5.5;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xdbe8ff, 0.72);
    rimLight.position.set(-7.5, 5.5, -6.5);
    scene.add(rimLight);

    const FLOOR_Y = -0.032;
    const GRID_Y = -0.022;
    const CONTACT_SHADOW_Y = -0.014;

    const configureGridHelper = (grid: THREE.GridHelper) => {
      grid.position.y = GRID_Y;
      grid.renderOrder = 1;
      const mats = Array.isArray(grid.material) ? grid.material : [grid.material];
      for (const m of mats) {
        m.depthWrite = false;
      }
    };

    const floorGeo = new THREE.PlaneGeometry(50, 50);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xe6ebf1,
      roughness: 0.92,
      metalness: 0.0,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = FLOOR_Y;
    floorMesh.receiveShadow = !isSoftwareGl;
    scene.add(floorMesh);

    let gridHelper = new THREE.GridHelper(18, 36, 0xbfc8d6, 0xd4dce6);
    configureGridHelper(gridHelper);
    scene.add(gridHelper);

    const shadowTex = createContactShadowTexture();
    const contactShadowGeo = new THREE.CircleGeometry(1, 40);
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    });
    const contactShadowMesh = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    contactShadowMesh.rotation.x = -Math.PI / 2;
    contactShadowMesh.position.y = CONTACT_SHADOW_Y;
    contactShadowMesh.renderOrder = 2;
    scene.add(contactShadowMesh);

    const modelHolder = new THREE.Group();
    modelHolder.name = 'cad_model_holder';
    scene.add(modelHolder);

    let activeModelGroup: THREE.Group | null = null;
    let activeGuidesGroup: THREE.Group | null = null;
    let rearDoorLeftPivotRef: THREE.Object3D | null = null;
    let rearDoorRightPivotRef: THREE.Object3D | null = null;

    const camTargetPos = new THREE.Vector3();
    const camTargetLook = new THREE.Vector3();
    let camTransitionActive = false;
    let currentDoorDeg = latestPropsRef.current.doorAngleDeg;
    let targetDoorDeg = latestPropsRef.current.doorAngleDeg;
    let lastTimestamp = performance.now();

    let rafId = 0;
    let timerId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;
    let lastWidth = Math.round(initW);
    let lastHeight = Math.round(initH);

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        timerId = window.setTimeout(cb, 60);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          timerId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          timerId = window.setTimeout(cb, 65);
        }
      };
      timerId = window.setTimeout(poll, 5);
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      rafId = requestAnimationFrame((now) => {
        if (disposed) return;
        renderDirty = false;
        const dt = Math.min(0.12, Math.max(0.001, (now - lastTimestamp) / 1000));
        lastTimestamp = now;

        let needsAnotherFrame = false;

        if (camTransitionActive) {
          if (isSoftwareGl) {
            camera.position.copy(camTargetPos);
            controls.target.copy(camTargetLook);
            camTransitionActive = false;
          } else {
            const lambda = 12;
            camera.position.x = THREE.MathUtils.damp(camera.position.x, camTargetPos.x, lambda, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, camTargetPos.y, lambda, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, camTargetPos.z, lambda, dt);
            controls.target.x = THREE.MathUtils.damp(controls.target.x, camTargetLook.x, lambda, dt);
            controls.target.y = THREE.MathUtils.damp(controls.target.y, camTargetLook.y, lambda, dt);
            controls.target.z = THREE.MathUtils.damp(controls.target.z, camTargetLook.z, lambda, dt);
            if (
              camera.position.distanceToSquared(camTargetPos) < 0.0004 &&
              controls.target.distanceToSquared(camTargetLook) < 0.0004
            ) {
              camera.position.copy(camTargetPos);
              controls.target.copy(camTargetLook);
              camTransitionActive = false;
            } else {
              needsAnotherFrame = true;
            }
          }
        }

        if (rearDoorLeftPivotRef || rearDoorRightPivotRef) {
          const diff = targetDoorDeg - currentDoorDeg;
          if (Math.abs(diff) > 0.25) {
            if (isSoftwareGl) {
              const step = Math.sign(diff) * Math.min(Math.abs(diff), 18);
              currentDoorDeg += step;
            } else {
              currentDoorDeg = THREE.MathUtils.damp(currentDoorDeg, targetDoorDeg, 7.5, dt);
            }
            if (Math.abs(targetDoorDeg - currentDoorDeg) > 0.25) {
              needsAnotherFrame = true;
            } else {
              currentDoorDeg = targetDoorDeg;
            }
          } else {
            currentDoorDeg = targetDoorDeg;
          }
          const rad = THREE.MathUtils.degToRad(currentDoorDeg);
          if (rearDoorLeftPivotRef) rearDoorLeftPivotRef.rotation.y = rad;
          if (rearDoorRightPivotRef) rearDoorRightPivotRef.rotation.y = -rad;
        }

        controls.update();
        updateDimensionLabelScales(activeGuidesGroup, camera);
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || needsAnotherFrame)) {
            requestRender();
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    const onControlsStart = () => {
      camTransitionActive = false;
      setActiveCameraPreset(null);
    };
    const onControlsChange = () => {
      if (!camTransitionActive) {
        const showFloor = camera.position.y >= 0.05;
        floorMesh.visible = showFloor;
        gridHelper.visible = showFloor;
        contactShadowMesh.visible = showFloor;
      }
      requestRender();
    };
    controls.addEventListener('start', onControlsStart);
    controls.addEventListener('change', onControlsChange);

    const rebuildGuides = () => {
      const p = latestPropsRef.current;
      if (activeGuidesGroup) {
        scene.remove(activeGuidesGroup);
        disposeGuidesGroup(activeGuidesGroup);
        activeGuidesGroup = null;
      }
      if (!p.showDimensions) {
        requestRender();
        return;
      }

      const wMm =
        p.modelType === 'organizer_box'
          ? Math.min(340, p.boxParams.width)
          : p.enclosureParams.width;
      const hMm =
        p.modelType === 'organizer_box'
          ? Math.min(340, p.boxParams.height)
          : p.enclosureParams.height;
      const dMm =
        p.modelType === 'organizer_box'
          ? Math.min(340, p.boxParams.depth)
          : p.enclosureParams.depth;

      activeGuidesGroup = buildDimensionGuides(
        wMm,
        hMm,
        dMm,
        p.theme,
        renderer.capabilities.getMaxAnisotropy(),
      );
      scene.add(activeGuidesGroup);
      updateDimensionLabelScales(activeGuidesGroup, camera);
      requestRender();
    };

    const applyTheme = (nextTheme: ThemeMode, shouldRebuildGuides = true) => {
      const isDark = nextTheme === 'dark';
      const bgHex = isDark ? 0x0c0e13 : 0xf3f4f6;
      scene.background = new THREE.Color(bgHex);
      scene.fog = new THREE.Fog(bgHex, 16, 42);
      floorMat.color.setHex(isDark ? 0x0f1218 : 0xf0f1f4);
      contactShadowMat.opacity = isDark ? 0.62 : 0.36;
      hemiLight.intensity = isDark ? 1.05 : 0.96;

      scene.remove(gridHelper);
      gridHelper.geometry.dispose();
      if (Array.isArray(gridHelper.material)) {
        gridHelper.material.forEach((m) => m.dispose());
      } else {
        gridHelper.material.dispose();
      }
      gridHelper = new THREE.GridHelper(
        18,
        36,
        isDark ? 0x252a35 : 0xd6dae2,
        isDark ? 0x171b24 : 0xe6e8ed,
      );
      configureGridHelper(gridHelper);
      gridHelper.visible = floorMesh.visible;
      scene.add(gridHelper);

      if (shouldRebuildGuides) {
        rebuildGuides();
      }
    };

    const applyDisplayMode = (mode: DisplayMode) => {
      if (!activeModelGroup) return;
      activeModelGroup.traverse((obj) => {
        if (obj instanceof THREE.LineSegments && obj.userData.isCadEdge) {
          obj.visible = mode === 'solid_edges' || mode === 'xray';
        }
        if (obj instanceof THREE.Mesh && obj.userData.isCadSolid) {
          const mat = obj.material as THREE.MeshStandardMaterial;
          const baseTransparent = Boolean(mat.userData.baseTransparent);
          const baseOpacity =
            typeof mat.userData.baseOpacity === 'number'
              ? mat.userData.baseOpacity
              : 1.0;

          mat.wireframe = mode === 'wireframe';
          if (mode === 'xray') {
            mat.transparent = true;
            mat.opacity = 0.30;
            mat.depthWrite = false;
          } else {
            mat.transparent = baseTransparent;
            mat.opacity = baseOpacity;
            mat.depthWrite = !baseTransparent;
          }
          mat.needsUpdate = true;
        }
      });
      requestRender();
    };

    const computePresetCamera = (preset: CameraPreset) => {
      const p = latestPropsRef.current;
      const wMm = p.modelType === 'organizer_box' ? p.boxParams.width : p.enclosureParams.width;
      const hMm = p.modelType === 'organizer_box' ? p.boxParams.height : p.enclosureParams.height;
      const dMm = p.modelType === 'organizer_box' ? p.boxParams.depth : p.enclosureParams.depth;

      const maxDim = Math.max(wMm, hMm, dMm) * MM_TO_WORLD;
      const dist = Math.max(3.6, maxDim * 2.2);
      const centerY = (hMm * MM_TO_WORLD) / 2;

      camTargetLook.set(0, Math.max(0.25, centerY - maxDim * 0.06), 0);

      const showFloor = preset !== 'bottom';
      floorMesh.visible = showFloor;
      gridHelper.visible = showFloor;
      contactShadowMesh.visible = showFloor;

      switch (preset) {
        case 'front':
          camTargetPos.set(0, centerY + maxDim * 0.08, dist * 1.05);
          break;
        case 'rear':
          camTargetPos.set(dist * 0.68, centerY + dist * 0.44, -dist * 1.12);
          break;
        case 'side':
          camTargetPos.set(dist * 1.08, centerY + maxDim * 0.08, 0.01);
          break;
        case 'left':
          camTargetPos.set(-dist * 1.08, centerY + maxDim * 0.08, 0.01);
          break;
        case 'top':
          camTargetPos.set(0, centerY + dist * 1.28, 0.28);
          break;
        case 'bottom':
          camTargetPos.set(dist * 0.32, -dist * 0.92, dist * 0.45);
          break;
        case 'iso':
        default:
          if (p.modelType === 'organizer_box') {
            camTargetPos.set(dist * 0.74, centerY + dist * 0.78, dist * 0.88);
          } else {
            camTargetPos.set(dist * 0.80, centerY + dist * 0.46, dist * 0.98);
          }
          break;
      }
      camTransitionActive = true;
      requestRender();
    };

    let activeManualGroup: THREE.Group | null = null;
    let manualInteractiveMeshes: THREE.Mesh[] = [];
    let hoveredManualKey: string | null = null;

    type ActiveDragSession =
      | {
          kind: 'equipment';
          pointerId: number;
          meta: Extract<ManualDragMeta, { kind: 'equipment' }>;
          dragPlane: THREE.Plane;
          startHitMm: THREE.Vector3;
          initialOffsetX: number;
          initialOffsetY: number;
          lastAppliedX: number;
          lastAppliedY: number;
        }
      | {
          kind: 'resize';
          pointerId: number;
          meta: Extract<ManualDragMeta, { kind: 'resize' }>;
          dragPlane: THREE.Plane;
          startAlongMm: number;
          anchorParams: EnclosureParams;
          lastDimVal: number;
        };

    let activeDrag: ActiveDragSession | null = null;
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const rayPlaneHitWorld = new THREE.Vector3();

    const rebuildManualGizmos = () => {
      const p = latestPropsRef.current;
      if (activeManualGroup) {
        scene.remove(activeManualGroup);
        disposeManualEditGizmos(activeManualGroup);
        activeManualGroup = null;
        manualInteractiveMeshes = [];
      }
      if (!p.manualEditMode || p.modelType !== 'electrical_enclosure') {
        requestRender();
        return;
      }
      const activeKey = activeDrag?.meta.handleKey ?? hoveredManualKey;
      const built = buildManualEditGizmos(p.enclosureParams, activeKey);
      built.group.scale.setScalar(MM_TO_WORLD);
      activeManualGroup = built.group;
      manualInteractiveMeshes = built.interactiveMeshes;
      scene.add(activeManualGroup);
      requestRender();
    };

    const setPointerRay = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
    };

    const pickManualMeta = (e: PointerEvent): ManualDragMeta | null => {
      if (manualInteractiveMeshes.length === 0) return null;
      setPointerRay(e);
      const hits = raycaster.intersectObjects(manualInteractiveMeshes, false);
      for (const hit of hits) {
        const meta = hit.object.userData.manualDrag as ManualDragMeta | undefined;
        if (meta) return meta;
      }
      return null;
    };

    const onCanvasPointerDown = (e: PointerEvent) => {
      const p = latestPropsRef.current;
      if (e.button !== 0 || !p.manualEditMode || p.modelType !== 'electrical_enclosure') return;
      const meta = pickManualMeta(e);
      if (!meta) return;

      e.stopPropagation();
      e.preventDefault();
      controls.enabled = false;
      try {
        renderer.domElement.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failures in synthetic environments
      }
      renderer.domElement.style.cursor = 'grabbing';

      if (meta.kind === 'equipment') {
        const item = p.enclosureParams.equipment.find((it) => it.id === meta.equipmentId);
        if (!item) {
          controls.enabled = true;
          return;
        }
        const planeOriginWorld = meta.originMm.clone().multiplyScalar(MM_TO_WORLD);
        const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(
          meta.nAxis,
          planeOriginWorld,
        );
        if (!raycaster.ray.intersectPlane(dragPlane, rayPlaneHitWorld)) {
          controls.enabled = true;
          return;
        }
        const startHitMm = rayPlaneHitWorld.clone().divideScalar(MM_TO_WORLD);
        activeDrag = {
          kind: 'equipment',
          pointerId: e.pointerId,
          meta,
          dragPlane,
          startHitMm,
          initialOffsetX: item.offsetX,
          initialOffsetY: item.offsetY,
          lastAppliedX: item.offsetX,
          lastAppliedY: item.offsetY,
        };
        setDragHud(`${meta.label} · X: ${item.offsetX} mm, Y: ${item.offsetY} mm`);
      } else {
        // Build a view-facing plane containing meta.axisDir through anchorWorld
        const camDir = new THREE.Vector3();
        camera.getWorldDirection(camDir);
        const perp = new THREE.Vector3().crossVectors(meta.axisDir, camDir);
        let planeNormal = new THREE.Vector3().crossVectors(perp, meta.axisDir);
        if (planeNormal.lengthSq() < 1e-6) {
          planeNormal = camDir.clone();
        }
        planeNormal.normalize();
        const anchorWorld = meta.anchorMm.clone().multiplyScalar(MM_TO_WORLD);
        const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(
          planeNormal,
          anchorWorld,
        );
        if (!raycaster.ray.intersectPlane(dragPlane, rayPlaneHitWorld)) {
          controls.enabled = true;
          return;
        }
        const startAlongMm = rayPlaneHitWorld.clone().divideScalar(MM_TO_WORLD).dot(meta.axisDir);
        const curDim =
          meta.axis === 'width'
            ? p.enclosureParams.width
            : meta.axis === 'height'
              ? p.enclosureParams.height
              : p.enclosureParams.depth;
        activeDrag = {
          kind: 'resize',
          pointerId: e.pointerId,
          meta,
          dragPlane,
          startAlongMm,
          anchorParams: {
            ...p.enclosureParams,
            equipment: p.enclosureParams.equipment.map((it) => ({ ...it })),
          },
          lastDimVal: curDim,
        };
        setDragHud(`${meta.label}: ${curDim} mm`);
      }

      rebuildManualGizmos();
    };

    const onCanvasPointerMove = (e: PointerEvent) => {
      const p = latestPropsRef.current;
      if (!p.manualEditMode || p.modelType !== 'electrical_enclosure') {
        if (renderer.domElement.style.cursor) renderer.domElement.style.cursor = '';
        return;
      }

      if (activeDrag) {
        setPointerRay(e);
        if (!raycaster.ray.intersectPlane(activeDrag.dragPlane, rayPlaneHitWorld)) return;
        const curHitMm = rayPlaneHitWorld.clone().divideScalar(MM_TO_WORLD);

        if (activeDrag.kind === 'equipment') {
          const { offsetX, offsetY } = computeDraggedEquipmentOffsets(
            activeDrag.meta,
            activeDrag.startHitMm,
            curHitMm,
            activeDrag.initialOffsetX,
            activeDrag.initialOffsetY,
          );
          if (offsetX !== activeDrag.lastAppliedX || offsetY !== activeDrag.lastAppliedY) {
            activeDrag.lastAppliedX = offsetX;
            activeDrag.lastAppliedY = offsetY;
            const targetEquipId = activeDrag.meta.equipmentId;
            setDragHud(`${activeDrag.meta.label} · X: ${offsetX} mm, Y: ${offsetY} mm`);
            p.onUpdateEnclosureParams?.({
              ...p.enclosureParams,
              equipment: p.enclosureParams.equipment.map((it) =>
                it.id === targetEquipId ? { ...it, offsetX, offsetY } : it,
              ),
            });
          }
        } else {
          const curAlongMm = curHitMm.dot(activeDrag.meta.axisDir);
          const deltaMm = curAlongMm - activeDrag.startAlongMm;
          const nextParams = computeResizedEnclosureParams(
            activeDrag.anchorParams,
            activeDrag.meta.axis,
            deltaMm,
          );
          const nextVal =
            activeDrag.meta.axis === 'width'
              ? nextParams.width
              : activeDrag.meta.axis === 'height'
                ? nextParams.height
                : nextParams.depth;
          if (nextVal !== activeDrag.lastDimVal) {
            activeDrag.lastDimVal = nextVal;
            setDragHud(`${activeDrag.meta.label}: ${nextVal} mm`);
            p.onUpdateEnclosureParams?.(nextParams);
          }
        }
        return;
      }

      // Hover feedback when not dragging
      const hoverMeta = pickManualMeta(e);
      const nextKey = hoverMeta?.handleKey ?? null;
      renderer.domElement.style.cursor = nextKey ? 'grab' : '';
      if (nextKey !== hoveredManualKey) {
        hoveredManualKey = nextKey;
        rebuildManualGizmos();
      }
    };

    const endManualDrag = () => {
      if (!activeDrag) return;
      const pid = activeDrag.pointerId;
      activeDrag = null;
      controls.enabled = true;
      renderer.domElement.style.cursor = hoveredManualKey ? 'grab' : '';
      try {
        renderer.domElement.releasePointerCapture(pid);
      } catch {
        // Ignore if not captured
      }
      setDragHud(null);
      rebuildManualGizmos();
    };

    renderer.domElement.addEventListener('pointerdown', onCanvasPointerDown, { capture: true });
    renderer.domElement.addEventListener('pointermove', onCanvasPointerMove);
    window.addEventListener('pointerup', endManualDrag);
    window.addEventListener('pointercancel', endManualDrag);

    const rebuildModel = () => {
      const p = latestPropsRef.current;
      if (activeModelGroup) {
        modelHolder.remove(activeModelGroup);
        disposeObject3D(activeModelGroup);
        activeModelGroup = null;
        rearDoorLeftPivotRef = null;
        rearDoorRightPivotRef = null;
      }

      let built: THREE.Group;
      let wMm: number;
      let dMm: number;

      if (p.modelType === 'organizer_box') {
        built = buildOrganizerBoxGroup(p.boxParams, p.materialId, {
          includeAnalyticBrep: false,
        });
        wMm = Math.min(340, p.boxParams.width);
        dMm = Math.min(340, p.boxParams.depth);
      } else {
        built = buildElectricalEnclosureGroup(p.enclosureParams, p.materialId, {
          showPreviewHardware: p.showPreviewHardware,
          includeAnalyticBrep: false,
        });
        wMm = p.enclosureParams.width;
        dMm = p.enclosureParams.depth;
        rearDoorLeftPivotRef = built.getObjectByName('rear_door_left_pivot') ?? null;
        rearDoorRightPivotRef = built.getObjectByName('rear_door_right_pivot') ?? null;
        const rad = THREE.MathUtils.degToRad(currentDoorDeg);
        if (rearDoorLeftPivotRef) rearDoorLeftPivotRef.rotation.y = rad;
        if (rearDoorRightPivotRef) rearDoorRightPivotRef.rotation.y = -rad;
      }

      built.scale.setScalar(MM_TO_WORLD);
      activeModelGroup = built;
      modelHolder.add(built);

      const footRadius = Math.hypot(wMm, dMm) * MM_TO_WORLD * 0.62;
      contactShadowMesh.scale.set(footRadius, footRadius, 1);

      rebuildGuides();
      rebuildManualGizmos();
      applyDisplayMode(p.displayMode);
      requestRender();
    };

    sceneApiRef.current = {
      rebuildModel,
      rebuildGuides,
      rebuildManualGizmos,
      applyDisplayMode,
      applyTheme,
      setCameraPreset: computePresetCamera,
      setDoorTargetDeg: (deg: number) => {
        targetDoorDeg = Math.max(0, Math.min(115, deg));
        requestRender();
      },
    };

    applyTheme(latestPropsRef.current.theme, false);
    rebuildModel();
    computePresetCamera('iso');
    syncedPropsRef.current = {
      ...latestPropsRef.current,
      cameraModelType: latestPropsRef.current.modelType,
    };
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const resizeObserver = new ResizeObserver((entries) => {
      if (disposed) return;
      for (const entry of entries) {
        const w = Math.max(Math.round(entry.contentRect.width), 100);
        const h = Math.max(Math.round(entry.contentRect.height), 100);
        if (w === lastWidth && h === lastHeight) continue;
        lastWidth = w;
        lastHeight = h;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
        controls.update();
        updateDimensionLabelScales(activeGuidesGroup, camera);
        renderer.render(scene, camera);
        requestRender();
      }
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      clearTimeout(timerId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onCanvasPointerDown, { capture: true });
      renderer.domElement.removeEventListener('pointermove', onCanvasPointerMove);
      window.removeEventListener('pointerup', endManualDrag);
      window.removeEventListener('pointercancel', endManualDrag);
      controls.removeEventListener('start', onControlsStart);
      controls.removeEventListener('change', onControlsChange);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      if (activeModelGroup) disposeObject3D(activeModelGroup);
      if (activeGuidesGroup) disposeGuidesGroup(activeGuidesGroup);
      if (activeManualGroup) disposeManualEditGizmos(activeManualGroup);
      floorGeo.dispose();
      floorMat.dispose();
      contactShadowGeo.dispose();
      contactShadowMat.dispose();
      shadowTex.dispose();
      gridHelper.geometry.dispose();
      if (Array.isArray(gridHelper.material)) {
        gridHelper.material.forEach((m) => m.dispose());
      } else {
        gridHelper.material.dispose();
      }
      envRT.dispose();
      renderer.dispose();
      sceneApiRef.current = null;
      syncedPropsRef.current = null;
    };
  }, []);

  useEffect(() => {
    const synced = syncedPropsRef.current;
    if (!synced || synced.theme === theme) return;
    synced.theme = theme;
    sceneApiRef.current?.applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const synced = syncedPropsRef.current;
    if (
      !synced ||
      (synced.modelType === modelType &&
        synced.boxParams === boxParams &&
        synced.enclosureParams === enclosureParams &&
        synced.materialId === materialId &&
        synced.showPreviewHardware === showPreviewHardware)
    ) {
      return;
    }
    synced.modelType = modelType;
    synced.boxParams = boxParams;
    synced.enclosureParams = enclosureParams;
    synced.materialId = materialId;
    synced.showPreviewHardware = showPreviewHardware;
    sceneApiRef.current?.rebuildModel();
  }, [modelType, boxParams, enclosureParams, materialId, showPreviewHardware]);

  useEffect(() => {
    const synced = syncedPropsRef.current;
    if (!synced || synced.showDimensions === showDimensions) return;
    synced.showDimensions = showDimensions;
    sceneApiRef.current?.rebuildGuides();
  }, [showDimensions]);

  useEffect(() => {
    const synced = syncedPropsRef.current;
    if (!synced || synced.cameraModelType === modelType) return;
    synced.cameraModelType = modelType;
    setActiveCameraPreset('iso');
    sceneApiRef.current?.setCameraPreset('iso');
  }, [modelType]);

  useEffect(() => {
    const synced = syncedPropsRef.current;
    if (!synced || synced.displayMode === displayMode) return;
    synced.displayMode = displayMode;
    sceneApiRef.current?.applyDisplayMode(displayMode);
  }, [displayMode]);

  useEffect(() => {
    const synced = syncedPropsRef.current;
    if (!synced || synced.doorAngleDeg === doorAngleDeg) return;
    synced.doorAngleDeg = doorAngleDeg;
    sceneApiRef.current?.setDoorTargetDeg(doorAngleDeg);
  }, [doorAngleDeg]);

  useEffect(() => {
    const synced = syncedPropsRef.current;
    if (!synced || synced.manualEditMode === manualEditMode) return;
    synced.manualEditMode = manualEditMode;
    sceneApiRef.current?.rebuildManualGizmos();
  }, [manualEditMode]);

  useEffect(() => {
    if (!focusCameraRequest) return;
    setActiveCameraPreset(focusCameraRequest.preset);
    sceneApiRef.current?.setCameraPreset(focusCameraRequest.preset);
  }, [focusCameraRequest]);

  const handleCameraClick = (preset: CameraPreset) => {
    setActiveCameraPreset(preset);
    sceneApiRef.current?.setCameraPreset(preset);
  };

  const isDoorOpen = doorAngleDeg > 8;

  const handleToggleDoor = () => {
    const nextAngle = isDoorOpen ? 0 : 105;
    onDoorAngleChange(nextAngle);
  };

  const rearDoorCfg = resolveRearDoorConfig(enclosureParams);
  const hasRearDoor = modelType === 'electrical_enclosure' && rearDoorCfg.hasDoor;
  const isDoubleDoor = modelType === 'electrical_enclosure' && rearDoorCfg.isDoubleDoor;

  return (
    <div
      className="relative flex-1 min-h-[340px] lg:min-h-0 h-full bg-[#F3F4F6] dark:bg-[#0C0E13] overflow-hidden select-none"
      data-testid="cad-3d-viewport"
      data-model-type={modelType}
      data-display-mode={displayMode}
      data-material={materialId}
      data-theme={theme}
      data-camera-preset={activeCameraPreset ?? 'custom'}
      data-show-dimensions={showDimensions ? 'true' : 'false'}
      data-door-angle={Math.round(doorAngleDeg)}
      data-double-door={isDoubleDoor ? 'true' : 'false'}
      data-manual-edit={manualEditMode ? 'true' : 'false'}
    >
      {/* Dedicated WebGL Mount Container */}
      <div ref={mountRef} className="absolute inset-0" />

      {/* Graceful WebGL Fallback */}
      {webglError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#F3F4F6] dark:bg-[#0C0E13] p-6 text-center z-20">
          <p className="text-base font-semibold text-[#14171F] dark:text-[#ECEFF4]">
            {t.webglErrorTitle}
          </p>
          <p className="mt-1 text-sm text-[#6B7280] dark:text-[#8E96A8]">
            {t.webglErrorDesc}
          </p>
        </div>
      )}

      {/* Whisper-Quiet Floating Top-Left Technical Readout + Stacked Manual Edit Banner */}
      <div className="pointer-events-none absolute top-3.5 left-3.5 sm:top-5 sm:left-5 z-10 max-w-[calc(100%-2rem)] flex flex-col items-start gap-2">
        <div className="bg-white/75 dark:bg-[#11141B]/75 backdrop-blur-md border border-black/[0.06] dark:border-white/[0.08] rounded-xl px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-[13.5px] text-[#6B7280] dark:text-[#8E96A8]">
            <span className="font-medium text-[#14171F] dark:text-[#F3F4F6]">
              {modelType === 'organizer_box'
                ? t.boxTitleShort
                : t.enclosureTitleShort}
            </span>
            <span aria-hidden="true" className="opacity-50">·</span>
            <span className="font-mono-num text-[#374151] dark:text-[#D1D5DB]">
              {summaryText}
            </span>
            {issueCount > 0 && (
              <>
                <span aria-hidden="true" className="opacity-50">·</span>
                <span
                  className={
                    hasErrors
                      ? 'font-medium text-red-600 dark:text-red-400'
                      : 'font-medium text-amber-600 dark:text-amber-400'
                  }
                >
                  {t.warningBadge(issueCount)}
                </span>
              </>
            )}
          </div>
          <p className="hidden sm:block mt-0.5 text-[11.5px] text-[#8A92A3] dark:text-[#6E7789]">
            {t.orbitHint}
          </p>
        </div>

        {manualEditMode && modelType === 'electrical_enclosure' && (
          <div
            data-testid="manual-edit-banner"
            className="pointer-events-auto inline-flex items-center gap-2 rounded-xl border border-[#1D5CE5]/35 bg-[#1D5CE5]/95 text-white px-3 py-1.5 text-xs shadow-lg backdrop-blur-md"
          >
            <Move className="w-3.5 h-3.5 shrink-0" />
            <span className="font-medium leading-snug">
              {dragHud ? (
                <span className="font-mono-num">{dragHud}</span>
              ) : (
                t.manualEditActiveHint
              )}
            </span>
            {onToggleManualEdit && (
              <button
                type="button"
                onClick={onToggleManualEdit}
                className="ml-1 rounded-md bg-white/20 hover:bg-white/30 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors"
              >
                {t.manualEditDoneBtn}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Collapsible Frosted Shapr3D-Style Bottom Control Dock */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center max-w-[96%]">
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          aria-expanded={!dockCollapsed}
          aria-label={dockCollapsed ? t.showDock : t.hideDock}
          className="mb-1.5 inline-flex items-center gap-1 rounded-lg border border-black/[0.06] dark:border-white/[0.08] bg-white/80 dark:bg-[#11141B]/80 backdrop-blur-md px-3 py-1 text-xs font-medium text-[#6B7280] dark:text-[#8E96A8] hover:text-[#14171F] dark:hover:text-white transition-colors whitespace-nowrap"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3 h-3" />
              <span>{t.showDock}</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3 h-3" />
              <span>{t.hideDock}</span>
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="max-w-full flex flex-wrap 2xl:flex-nowrap items-center justify-center gap-x-2 gap-y-1.5 rounded-xl border border-black/[0.07] dark:border-white/[0.08] bg-white/84 dark:bg-[#11141B]/84 backdrop-blur-md px-2.5 py-1.5 shadow-[0_8px_24px_rgba(15,23,42,0.06)] dark:shadow-[0_8px_28px_rgba(0,0,0,0.45)]">
            {/* Camera Presets */}
            <div className="flex items-center gap-0.5" role="group" aria-label="Camera views">
              {cameraPresets.map((preset) => {
                const active = activeCameraPreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={preset.testId}
                    onClick={() => handleCameraClick(preset.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#14171F] dark:bg-[#F3F4F6] text-white dark:text-[#0B0D12]'
                        : 'text-[#555E6F] dark:text-[#9CA3B5] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-[#14171F] dark:hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => handleCameraClick('iso')}
                aria-label={t.camResetAria}
                title={t.camResetAria}
                className="p-1.5 rounded-lg text-[#6B7280] dark:text-[#8E96A8] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-[#14171F] dark:hover:text-white transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="h-4 w-px bg-black/[0.08] dark:bg-white/[0.10] hidden 2xl:block" aria-hidden="true" />

            {/* Display Modes */}
            <div className="flex items-center gap-0.5" role="group" aria-label="Display mode">
              {displayModes.map((m) => {
                const active = displayMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onDisplayModeChange(m.id)}
                    className={`px-2 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-black/[0.08] dark:bg-white/[0.14] text-[#14171F] dark:text-white'
                        : 'text-[#6B7280] dark:text-[#8E96A8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] hover:text-[#14171F] dark:hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            <div className="h-4 w-px bg-black/[0.08] dark:bg-white/[0.10] hidden 2xl:block" aria-hidden="true" />

            {/* Minimalist Circular Material Finish Swatches */}
            <div className="flex items-center gap-1.5 px-0.5" role="group" aria-label="Materials">
              {availableMaterials.map((mat) => {
                const active = materialId === mat.id;
                const matName = lang === 'th' ? mat.labelTh : mat.labelEn;
                return (
                  <button
                    key={mat.id}
                    type="button"
                    onClick={() => onMaterialChange(mat.id)}
                    title={matName}
                    aria-label={matName}
                    aria-pressed={active}
                    className={`w-5 h-5 rounded-full flex items-center justify-center transition-all shrink-0 ${
                      active
                        ? 'ring-2 ring-[#14171F] dark:ring-[#F3F4F6] ring-offset-1 ring-offset-white dark:ring-offset-[#11141B]'
                        : 'opacity-75 hover:opacity-100'
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-full border border-black/15 dark:border-white/20 block"
                      style={{
                        background: mat.transparent
                          ? 'linear-gradient(135deg, #E8F6FE 0%, #9AD0EC 100%)'
                          : mat.color,
                      }}
                    />
                  </button>
                );
              })}
            </div>

            <div className="h-4 w-px bg-black/[0.08] dark:bg-white/[0.10] hidden 2xl:block" aria-hidden="true" />

            {/* Dimension Guide Toggle + Enclosure-Specific Viewport Controls */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="toggle-dimensions-btn"
                onClick={onToggleDimensions}
                aria-pressed={showDimensions}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showDimensions
                    ? 'bg-black/[0.08] dark:bg-white/[0.14] text-[#14171F] dark:text-white'
                    : 'text-[#6B7280] dark:text-[#8E96A8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                }`}
              >
                <Ruler className="w-3.5 h-3.5" />
                <span>{t.toggleDimensions}</span>
              </button>

              {modelType === 'electrical_enclosure' && (
                <>
                  {hasRearDoor && (
                    <button
                      type="button"
                      data-testid="toggle-hinged-door"
                      onClick={handleToggleDoor}
                      aria-pressed={isDoorOpen}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        isDoorOpen
                          ? 'bg-[#14171F] dark:bg-[#F3F4F6] text-white dark:text-[#0B0D12]'
                          : 'text-[#6B7280] dark:text-[#8E96A8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      {isDoorOpen ? (
                        <DoorClosed className="w-3.5 h-3.5" />
                      ) : (
                        <DoorOpen className="w-3.5 h-3.5" />
                      )}
                      <span>{isDoorOpen ? t.closeDoor : t.openDoor}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onTogglePreviewHardware}
                    aria-pressed={showPreviewHardware}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      showPreviewHardware
                        ? 'bg-black/[0.08] dark:bg-white/[0.14] text-[#14171F] dark:text-white'
                        : 'text-[#6B7280] dark:text-[#8E96A8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    <span>{t.previewHardware}</span>
                  </button>

                  {onToggleManualEdit && (
                    <button
                      type="button"
                      data-testid="toggle-manual-edit"
                      onClick={onToggleManualEdit}
                      aria-pressed={manualEditMode}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        manualEditMode
                          ? 'bg-[#1D5CE5] text-white shadow-xs'
                          : 'text-[#6B7280] dark:text-[#8E96A8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <Move className="w-3.5 h-3.5" />
                      <span>{t.manualEditBtn}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
