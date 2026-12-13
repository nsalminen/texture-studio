import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Circle,
  Layers,
  Pause,
  Play,
  RectangleHorizontal,
  RotateCcw,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { useI18n } from '../../i18n/I18nContext';
import { buildCreviceAoCanvas } from '../../lib/creviceAo';
import type { PhysicalScale, ReliefSource, SurfaceFinishState } from '../../types/material';
import type { PbrCanvasSet } from './SingleSwatchViewport';

type PreviewGeometry = 'cube' | 'wall' | 'floor' | 'sphere';
type LightingPreset = 'daylight' | 'warm' | 'overcast' | 'grazing';

interface CubePreview3DProps {
  adjustedCanvas: HTMLCanvasElement | null;
  pbrCanvases?: PbrCanvasSet;
  pbrTick?: number;
  renderTick: number;
  physicalScale?: PhysicalScale;
  surfaceFinish: SurfaceFinishState;
  pbrEnabled: boolean;
  onTogglePbr: () => void;
  showSurfaceShortcut?: boolean;
  onOpenSurfaceSettings?: () => void;
}

const GEOMETRY_ORBITS: Record<PreviewGeometry, { theta: number; phi: number; radius: number }> = {
  cube: { theta: 0.68, phi: 1.14, radius: 4.95 },
  wall: { theta: 0.24, phi: 1.44, radius: 4.55 },
  floor: { theta: 0.42, phi: 0.72, radius: 5.15 },
  sphere: { theta: 0.68, phi: 1.14, radius: 4.85 },
};

const LIGHTING_PRESETS: Record<
  LightingPreset,
  {
    bg: number;
    envIntensity: number;
    ambientColor: number;
    ambientIntensity: number;
    keyPos: [number, number, number];
    keyColor: number;
    keyIntensity: number;
    fillColor: number;
    fillIntensity: number;
    rimColor: number;
    rimIntensity: number;
  }
> = {
  daylight: {
    bg: 0xf7f7f5,
    envIntensity: 0.7,
    ambientColor: 0xffffff,
    ambientIntensity: 0.16,
    keyPos: [4.5, 6.2, 5.0],
    keyColor: 0xfffcf8,
    keyIntensity: 1.45,
    fillColor: 0xeef4ff,
    fillIntensity: 0.45,
    rimColor: 0xffffff,
    rimIntensity: 0.35,
  },
  warm: {
    bg: 0xf6f3ee,
    envIntensity: 0.6,
    ambientColor: 0xfff1dc,
    ambientIntensity: 0.15,
    keyPos: [4.5, 6.2, 5.0],
    keyColor: 0xffd9a8,
    keyIntensity: 1.55,
    fillColor: 0xfff0dd,
    fillIntensity: 0.4,
    rimColor: 0xffe4c4,
    rimIntensity: 0.3,
  },
  overcast: {
    bg: 0xf5f5f5,
    envIntensity: 0.9,
    ambientColor: 0xffffff,
    ambientIntensity: 0.22,
    keyPos: [3.2, 6.8, 4.5],
    keyColor: 0xffffff,
    keyIntensity: 0.72,
    fillColor: 0xffffff,
    fillIntensity: 0.48,
    rimColor: 0xffffff,
    rimIntensity: 0.22,
  },
  grazing: {
    bg: 0xf6f6f4,
    envIntensity: 0.42,
    ambientColor: 0xffffff,
    ambientIntensity: 0.12,
    keyPos: [-6.2, 2.2, 1.8],
    keyColor: 0xfff8ee,
    keyIntensity: 2.15,
    fillColor: 0xe8f0ff,
    fillIntensity: 0.22,
    rimColor: 0xffffff,
    rimIntensity: 0.18,
  },
};

export function CubePreview3D({
  adjustedCanvas,
  pbrCanvases,
  pbrTick = 0,
  renderTick,
  physicalScale,
  surfaceFinish,
  pbrEnabled,
  onTogglePbr,
  showSurfaceShortcut = false,
  onOpenSurfaceSettings,
}: CubePreview3DProps) {
  const { t } = useI18n();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [geometryKind, setGeometryKind] = useState<PreviewGeometry>('cube');
  const [uvRepeat, setUvRepeat] = useState(2);
  const [lighting, setLighting] = useState<LightingPreset>('daylight');
  const [autoRotate, setAutoRotate] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [contextEpoch, setContextEpoch] = useState(0);

  const hasNormalMap = Boolean(pbrCanvases?.normal);
  const hasHeightMap = Boolean(pbrCanvases?.height);
  const hasDedicatedAo = Boolean(pbrCanvases?.ao);
  const hasAnyPbrMap = Boolean(
    hasNormalMap ||
      pbrCanvases?.roughness ||
      hasHeightMap ||
      pbrCanvases?.metalness ||
      hasDedicatedAo ||
      pbrCanvases?.opacity
  );

  const activeRelief: ReliefSource =
    hasNormalMap && hasHeightMap
      ? surfaceFinish.reliefSource
      : hasNormalMap
        ? 'normal'
        : hasHeightMap
          ? 'height'
          : 'normal';

  // Prefer real imported AO map; fall back to crevice-only AO derived from Height when no dedicated AO exists
  const resolvedAoCanvas = useMemo(() => {
    if (pbrCanvases?.ao) return pbrCanvases.ao;
    if (pbrCanvases?.height) return buildCreviceAoCanvas(pbrCanvases.height);
    return null;
    // pbrTick ensures regeneration when an underlying map canvas refreshes
  }, [pbrCanvases?.ao, pbrCanvases?.height, pbrTick]);

  // Compute true real-world aspect UV repeat so square tiles stay square on Wall/Floor/Sphere
  // and rectangular planks/tiles preserve their widthCm / heightCm proportions
  const tileAspect = physicalScale
    ? Math.max(0.15, Math.min(6, physicalScale.widthCm / Math.max(1, physicalScale.heightCm)))
    : 1;
  const surfaceAspect =
    geometryKind === 'wall' ? 2.55 / 1.95 : geometryKind === 'sphere' ? 2.0 : 1.0;
  const repeatX = uvRepeat * (surfaceAspect / tileAspect);
  const repeatY = uvRepeat;

  // Persistent Three.js scene refs
  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    mesh: THREE.Mesh;
    shadowPlane: THREE.Mesh;
    material: THREE.MeshPhysicalMaterial;
    texture: THREE.CanvasTexture | null;
    normalTex: THREE.CanvasTexture | null;
    roughnessTex: THREE.CanvasTexture | null;
    bumpTex: THREE.CanvasTexture | null;
    displacementTex: THREE.CanvasTexture | null;
    metalnessTex: THREE.CanvasTexture | null;
    aoTex: THREE.CanvasTexture | null;
    alphaTex: THREE.CanvasTexture | null;
    envRT: THREE.WebGLRenderTarget | null;
    ambient: THREE.AmbientLight;
    keyLight: THREE.DirectionalLight;
    fillLight: THREE.DirectionalLight;
    rimLight: THREE.DirectionalLight;
    orbit: {
      theta: number;
      phi: number;
      radius: number;
      targetTheta: number;
      targetPhi: number;
      targetRadius: number;
    };
    autoRotate: boolean;
  } | null>(null);

  useEffect(() => {
    if (sceneRef.current) {
      sceneRef.current.autoRotate = autoRotate;
    }
  }, [autoRotate]);

  // Mount Three.js WebGL scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('WebGL is unavailable in this browser context.');
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const initW = Math.max(container.clientWidth, 320);
    const initH = Math.max(container.clientHeight, 320);
    renderer.setSize(initW, initH, false);
    renderer.domElement.style.position = 'absolute';
    renderer.domElement.style.inset = '0';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(LIGHTING_PRESETS.daylight.bg);

    // Studio IBL environment (PMREM RoomEnvironment) for physically accurate r187 reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = LIGHTING_PRESETS.daylight.envIntensity;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(36, initW / initH, 0.1, 100);

    const ambient = new THREE.AmbientLight(0xffffff, LIGHTING_PRESETS.daylight.ambientIntensity);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xfffcf8, LIGHTING_PRESETS.daylight.keyIntensity);
    keyLight.position.set(...LIGHTING_PRESETS.daylight.keyPos);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.radius = 2.5;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xeef4ff, LIGHTING_PRESETS.daylight.fillIntensity);
    fillLight.position.set(-5.0, 2.5, 3.0);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffffff, LIGHTING_PRESETS.daylight.rimIntensity);
    rimLight.position.set(0.5, 4.0, -5.5);
    scene.add(rimLight);

    // Subtle matte studio shadow catcher floor (hidden when inspecting horizontal Floor slab)
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 18),
      new THREE.ShadowMaterial({ opacity: 0.05 })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -1.25;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    const material = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.65,
      metalness: 0.0,
      ior: 1.5,
      clearcoat: 0.0,
      clearcoatRoughness: 0.08,
    });

    const cubeGeo = new THREE.BoxGeometry(1.75, 1.75, 1.75);
    const mesh = new THREE.Mesh(cubeGeo, material);
    mesh.castShadow = true;
    // Convex studio sample never needs self-shadowing (prevents normal-mapped shadow acne)
    mesh.receiveShadow = false;
    scene.add(mesh);

    const initOrbit = GEOMETRY_ORBITS.cube;
    const orbit = {
      theta: initOrbit.theta,
      phi: initOrbit.phi,
      radius: initOrbit.radius,
      targetTheta: initOrbit.theta,
      targetPhi: initOrbit.phi,
      targetRadius: initOrbit.radius,
    };

    sceneRef.current = {
      renderer,
      scene,
      camera,
      mesh,
      shadowPlane,
      material,
      texture: null,
      normalTex: null,
      roughnessTex: null,
      bumpTex: null,
      displacementTex: null,
      metalnessTex: null,
      aoTex: null,
      alphaTex: null,
      envRT,
      ambient,
      keyLight,
      fillLight,
      rimLight,
      orbit,
      autoRotate: false,
    };

    // Pointer orbit interaction & WebGL sleep/wake context-loss recovery
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let isContextLost = false;

    const onContextLost = (e: Event) => {
      e.preventDefault();
      isContextLost = true;
      setContextLost(true);
    };
    const onContextRestored = () => {
      isContextLost = false;
      setContextLost(false);
      setContextEpoch((n) => n + 1);
    };

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      renderer.domElement.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      orbit.targetTheta -= dx * 0.0085;
      orbit.targetPhi = Math.max(0.22, Math.min(Math.PI - 0.25, orbit.targetPhi - dy * 0.0085));
    };
    const onPointerUp = () => {
      dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      orbit.targetRadius = Math.max(2.4, Math.min(7.5, orbit.targetRadius + e.deltaY * 0.0035));
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);

    let resizeRaf = 0;
    const resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        const w = Math.max(container.clientWidth, 1);
        const h = Math.max(container.clientHeight, 1);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
      });
    });
    resizeObserver.observe(container);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (isContextLost) return;
      const state = sceneRef.current;
      if (!state) return;

      if (state.autoRotate && !dragging) {
        orbit.targetTheta += 0.0045;
      }

      orbit.theta += (orbit.targetTheta - orbit.theta) * 0.12;
      orbit.phi += (orbit.targetPhi - orbit.phi) * 0.12;
      orbit.radius += (orbit.targetRadius - orbit.radius) * 0.12;

      camera.position.set(
        orbit.radius * Math.sin(orbit.phi) * Math.sin(orbit.theta),
        orbit.radius * Math.cos(orbit.phi),
        orbit.radius * Math.sin(orbit.phi) * Math.cos(orbit.theta)
      );
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(resizeRaf);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      sceneRef.current?.texture?.dispose();
      sceneRef.current?.normalTex?.dispose();
      sceneRef.current?.roughnessTex?.dispose();
      sceneRef.current?.bumpTex?.dispose();
      sceneRef.current?.displacementTex?.dispose();
      sceneRef.current?.metalnessTex?.dispose();
      sceneRef.current?.aoTex?.dispose();
      sceneRef.current?.alphaTex?.dispose();
      sceneRef.current?.envRT?.dispose();
      mesh.geometry.dispose();
      material.dispose();
      shadowPlane.geometry.dispose();
      (shadowPlane.material as THREE.Material).dispose();
      renderer.dispose();
      sceneRef.current = null;
    };
  }, [contextEpoch]);

  // Update geometry and smoothly frame the camera when switching Cube / Wall / Floor / Sphere
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;

    state.mesh.geometry.dispose();
    if (geometryKind === 'cube') {
      state.mesh.geometry = new THREE.BoxGeometry(1.75, 1.75, 1.75);
      state.mesh.rotation.set(0, 0, 0);
      state.mesh.position.set(0, 0, 0);
      state.shadowPlane.visible = true;
    } else if (geometryKind === 'wall') {
      // High-density 384×384 wall plane keeps narrow vertical battens/beams flat-topped & crisp
      state.mesh.geometry = new THREE.PlaneGeometry(2.55, 1.95, 384, 384);
      state.mesh.rotation.set(0, 0, 0);
      state.mesh.position.set(0, 0, 0);
      state.shadowPlane.visible = true;
    } else if (geometryKind === 'floor') {
      // High-density horizontal 384×384 floor slab viewed from a natural standing angle
      state.mesh.geometry = new THREE.PlaneGeometry(2.85, 2.85, 384, 384);
      state.mesh.rotation.set(-Math.PI / 2, 0, 0);
      state.mesh.position.set(0, -0.08, 0);
      state.shadowPlane.visible = false;
    } else {
      // High-density sphere prevents thin battens/beams from tenting into triangles during displacement
      state.mesh.geometry = new THREE.SphereGeometry(1.18, 256, 160);
      state.mesh.rotation.set(0, 0, 0);
      state.mesh.position.set(0, 0, 0);
      state.shadowPlane.visible = true;
    }

    const view = GEOMETRY_ORBITS[geometryKind];
    state.orbit.targetTheta = view.theta;
    state.orbit.targetPhi = view.phi;
    state.orbit.targetRadius = view.radius;
  }, [geometryKind, contextEpoch]);

  // Update lighting preset (including raking key-light position for Grazing)
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    const preset = LIGHTING_PRESETS[lighting];
    state.scene.background = new THREE.Color(preset.bg);
    state.scene.environmentIntensity = preset.envIntensity;
    state.ambient.color.setHex(preset.ambientColor);
    state.ambient.intensity = preset.ambientIntensity;
    state.keyLight.position.set(...preset.keyPos);
    state.keyLight.color.setHex(preset.keyColor);
    state.keyLight.intensity = preset.keyIntensity;
    state.fillLight.color.setHex(preset.fillColor);
    state.fillLight.intensity = preset.fillIntensity;
    state.rimLight.color.setHex(preset.rimColor);
    state.rimLight.intensity = preset.rimIntensity;
  }, [lighting, contextEpoch]);

  // Update physical surface parameters, relief strength, AO intensity & face culling
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;

    const usingRoughnessMap = Boolean(pbrEnabled && pbrCanvases?.roughness);
    const usingMetalnessMap = Boolean(pbrEnabled && pbrCanvases?.metalness);
    const usingOpacityMap = Boolean(pbrEnabled && pbrCanvases?.opacity);
    const usingDedicatedAo = Boolean(pbrEnabled && hasDedicatedAo);
    const usingCreviceAo = Boolean(pbrEnabled && !hasDedicatedAo && hasHeightMap);
    const usingDisplacement = Boolean(
      pbrEnabled &&
        hasHeightMap &&
        geometryKind !== 'cube' &&
        (activeRelief === 'height' || activeRelief === 'both')
    );

    const clampedDepth = Math.min(1.0, surfaceFinish.reliefAmount);
    const repeatDamping = 1 / Math.sqrt(Math.max(1, Math.max(repeatX, repeatY)));
    const dispScale = usingDisplacement ? 0.028 * clampedDepth * repeatDamping : 0;

    // When a PBR map is active, Three.js multiplies scalar factor * map pixel
    state.material.roughness = usingRoughnessMap ? 1.0 : surfaceFinish.roughness;
    state.material.metalness = usingMetalnessMap ? 1.0 : surfaceFinish.metalness;
    state.material.ior = surfaceFinish.ior;
    state.material.clearcoat = surfaceFinish.clearcoat;
    state.material.clearcoatRoughness = 0.08;
    state.material.alphaTest = usingOpacityMap ? 0.5 : 0;
    state.material.side =
      geometryKind === 'wall' || geometryKind === 'floor' || usingOpacityMap
        ? THREE.DoubleSide
        : THREE.FrontSide;
    state.material.aoMapIntensity = usingDedicatedAo
      ? 0.8
      : usingCreviceAo
        ? 0.5 * Math.min(1.0, surfaceFinish.reliefAmount)
        : 0;
    state.material.normalScale.set(surfaceFinish.reliefAmount, surfaceFinish.reliefAmount);
    state.material.bumpScale = 0.035 * surfaceFinish.reliefAmount;
    state.material.displacementScale = dispScale;
    state.material.displacementBias = -0.5 * dispScale;
    state.material.needsUpdate = true;
  }, [
    surfaceFinish,
    pbrEnabled,
    pbrCanvases?.roughness,
    pbrCanvases?.metalness,
    pbrCanvases?.opacity,
    hasDedicatedAo,
    hasHeightMap,
    geometryKind,
    activeRelief,
    repeatX,
    repeatY,
    contextEpoch,
  ]);

  // Bind / refresh live PBR companion maps in linear color space (explicit channel 0 for AO)
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;

    const maxAniso = Math.min(8, state.renderer.capabilities.getMaxAnisotropy());
    const bindLinearMap = (
      currentTex: THREE.CanvasTexture | null,
      sourceCanvas: HTMLCanvasElement | null | undefined,
      enabled: boolean,
      uvChannel?: number
    ): THREE.CanvasTexture | null => {
      if (!enabled || !sourceCanvas) {
        currentTex?.dispose();
        return null;
      }
      if (!currentTex || currentTex.image !== sourceCanvas) {
        currentTex?.dispose();
        const tex = new THREE.CanvasTexture(sourceCanvas);
        tex.colorSpace = THREE.NoColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = maxAniso;
        if (typeof uvChannel === 'number') {
          tex.channel = uvChannel;
        }
        tex.repeat.set(repeatX, repeatY);
        tex.needsUpdate = true;
        return tex;
      }
      if (typeof uvChannel === 'number') {
        currentTex.channel = uvChannel;
      }
      currentTex.repeat.set(repeatX, repeatY);
      currentTex.needsUpdate = true;
      return currentTex;
    };

    const useNormal =
      pbrEnabled && hasNormalMap && (activeRelief === 'normal' || activeRelief === 'both');
    const useDisplacement =
      pbrEnabled &&
      hasHeightMap &&
      geometryKind !== 'cube' &&
      (activeRelief === 'height' || activeRelief === 'both');
    const useHeightBump = pbrEnabled && hasHeightMap && activeRelief === 'height';

    state.normalTex = bindLinearMap(state.normalTex, pbrCanvases?.normal, useNormal);
    state.roughnessTex = bindLinearMap(state.roughnessTex, pbrCanvases?.roughness, pbrEnabled);
    state.bumpTex = bindLinearMap(state.bumpTex, pbrCanvases?.height, useHeightBump);
    state.displacementTex = bindLinearMap(
      state.displacementTex,
      pbrCanvases?.height,
      useDisplacement
    );
    state.metalnessTex = bindLinearMap(state.metalnessTex, pbrCanvases?.metalness, pbrEnabled);
    state.aoTex = bindLinearMap(state.aoTex, resolvedAoCanvas, pbrEnabled, 0);
    state.alphaTex = bindLinearMap(state.alphaTex, pbrCanvases?.opacity, pbrEnabled);

    state.material.normalMap = state.normalTex;
    state.material.roughnessMap = state.roughnessTex;
    state.material.bumpMap = state.bumpTex;
    state.material.displacementMap = state.displacementTex;
    state.material.metalnessMap = state.metalnessTex;
    state.material.aoMap = state.aoTex;
    state.material.alphaMap = state.alphaTex;
    state.material.needsUpdate = true;
  }, [
    pbrCanvases,
    resolvedAoCanvas,
    pbrEnabled,
    hasNormalMap,
    hasHeightMap,
    activeRelief,
    repeatX,
    repeatY,
    pbrTick,
    geometryKind,
    contextEpoch,
  ]);

  // Bind / refresh live adjusted diffuse canvas texture & physical aspect UV repeat
  useEffect(() => {
    const state = sceneRef.current;
    if (!state || !adjustedCanvas) return;

    if (!state.texture || state.texture.image !== adjustedCanvas) {
      state.texture?.dispose();
      const tex = new THREE.CanvasTexture(adjustedCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = Math.min(8, state.renderer.capabilities.getMaxAnisotropy());
      state.texture = tex;
      state.material.map = tex;
      state.material.needsUpdate = true;
    }

    state.texture.repeat.set(repeatX, repeatY);
    state.texture.needsUpdate = true;
  }, [adjustedCanvas, repeatX, repeatY, renderTick, contextEpoch]);

  const handleResetOrbit = () => {
    const state = sceneRef.current;
    if (!state) return;
    const view = GEOMETRY_ORBITS[geometryKind];
    state.orbit.targetTheta = view.theta;
    state.orbit.targetPhi = view.phi;
    state.orbit.targetRadius = view.radius;
  };

  if (webglError) {
    return (
      <div className="flex h-full min-h-[380px] items-center justify-center bg-[#fafaf9] p-8 text-center text-[13px] text-[#5c5c58]">
        {t.inspector.webglUnavailable}
      </div>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[#f7f7f5]">
      {/* Interactive WebGL Stage */}
      <div
        ref={mountRef}
        onDoubleClick={handleResetOrbit}
        className="relative min-h-0 flex-1 cursor-grab overflow-hidden active:cursor-grabbing"
        title={t.inspector.orbitHint}
      />

      {contextLost && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-[#f7f7f5]/85 backdrop-blur-[2px]">
          <div className="flex items-center gap-2 rounded-full border border-[#eaeae7] bg-white px-3.5 py-1.5 text-[12px] font-medium text-[#5c5c58] shadow-xs">
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-[#d4d4d0] border-t-[#141414]" />
            <span>{t.inspector.preparingSwatch}</span>
          </div>
        </div>
      )}

      {/* Top-Left Subtle Hint */}
      <div className="pointer-events-none absolute top-3 left-3.5 rounded-full border border-[#eaeae7] bg-white/85 px-2.5 py-1 text-[11px] text-[#5c5c58] backdrop-blur-xs">
        {t.inspector.orbitHint}
      </div>

      {/* Top-Right Surface Shortcut, PBR Toggle, Turntable & Reset */}
      <div className="absolute top-3 right-3.5 flex items-center gap-1.5">
        {showSurfaceShortcut && onOpenSurfaceSettings && (
          <button
            type="button"
            onClick={onOpenSurfaceSettings}
            title={t.inspector.surfaceShortcutTitle}
            className="inline-flex items-center gap-1 rounded-md border border-[#eaeae7] bg-white/90 px-2 py-1 text-[11px] font-medium text-[#141414] backdrop-blur-xs transition-colors hover:border-[#141414]"
          >
            <SlidersHorizontal className="h-3 w-3" strokeWidth={1.6} />
            {t.inspector.surfaceShortcutBtn}
          </button>
        )}
        {hasAnyPbrMap && (
          <button
            type="button"
            onClick={onTogglePbr}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium backdrop-blur-xs transition-colors ${
              pbrEnabled
                ? 'border-[#141414] bg-[#141414] text-white'
                : 'border-[#eaeae7] bg-white/90 text-[#5c5c58] hover:text-[#141414]'
            }`}
          >
            <Layers className="h-3 w-3" strokeWidth={1.6} />
            {pbrEnabled ? t.inspector.pbrMapsActive : t.inspector.pbrMapsOff}
          </button>
        )}
        <button
          type="button"
          onClick={() => setAutoRotate((v) => !v)}
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium backdrop-blur-xs transition-colors ${
            autoRotate
              ? 'border-[#141414] bg-[#141414] text-white'
              : 'border-[#eaeae7] bg-white/90 text-[#5c5c58] hover:text-[#141414]'
          }`}
        >
          {autoRotate ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          {t.inspector.spinBtn}
        </button>
        <button
          type="button"
          onClick={handleResetOrbit}
          className="rounded-md border border-[#eaeae7] bg-white/90 p-1.5 text-[#5c5c58] backdrop-blur-xs hover:text-[#141414]"
          title={t.inspector.resetCamera}
          aria-label={t.inspector.resetCamera}
        >
          <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
        </button>
      </div>

      {/* Bottom 3D Stage Controls — Strictly Single-Row Camera & Stage Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 border-t border-[#eaeae7] bg-white px-3 py-2">
        {/* Geometry Picker */}
        <div className="flex shrink-0 items-center gap-1">
          {(
            [
              { id: 'cube', label: t.inspector.geomCube, icon: Box },
              { id: 'wall', label: t.inspector.geomWall, icon: Square },
              { id: 'floor', label: t.inspector.geomFloor, icon: RectangleHorizontal },
              { id: 'sphere', label: t.inspector.geomSphere, icon: Circle },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setGeometryKind(id)}
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                geometryKind === id
                  ? 'bg-[#141414] text-white'
                  : 'bg-[#f4f4f2] text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              <Icon className="h-3 w-3 shrink-0" strokeWidth={1.6} />
              {label}
            </button>
          ))}
        </div>

        {/* UV Repeat */}
        <div className="flex shrink-0 items-center gap-1">
          <span className="mr-0.5 whitespace-nowrap text-[11px] font-medium text-[#8a8a84]">
            {t.inspector.repeatLabel}
          </span>
          {[1, 2, 3, 4].map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setUvRepeat(r)}
              className={`rounded-md px-1.5 py-1 text-[11px] font-medium tabular-nums transition-colors ${
                uvRepeat === r
                  ? 'bg-[#141414] text-white'
                  : 'bg-[#f4f4f2] text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              {r}×
            </button>
          ))}
        </div>

        {/* Lighting Preset */}
        <div className="flex shrink-0 items-center gap-0.5">
          {(Object.keys(LIGHTING_PRESETS) as LightingPreset[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setLighting(key)}
              title={key === 'grazing' ? t.inspector.lightGrazingTitle : undefined}
              className={`whitespace-nowrap rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                lighting === key
                  ? 'border-[#141414] bg-[#fafaf9] text-[#141414]'
                  : 'border-transparent text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              {key === 'daylight'
                ? t.inspector.lightDaylight
                : key === 'warm'
                  ? t.inspector.lightWarm
                  : key === 'overcast'
                    ? t.inspector.lightNeutral
                    : t.inspector.lightGrazing}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
