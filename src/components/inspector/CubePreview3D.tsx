import { useEffect, useRef, useState } from 'react';
import { Box, Circle, Layers, Pause, Play, RotateCcw, Square } from 'lucide-react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { useI18n } from '../../i18n/I18nContext';
import type { PhysicalScale } from '../../types/material';
import type { PbrCanvasSet } from './SingleSwatchViewport';

type PreviewGeometry = 'cube' | 'sphere' | 'plane';
type LightingPreset = 'daylight' | 'warm' | 'overcast';
type ReliefSource = 'normal' | 'height' | 'both';

interface CubePreview3DProps {
  adjustedCanvas: HTMLCanvasElement | null;
  pbrCanvases?: PbrCanvasSet;
  pbrTick?: number;
  renderTick: number;
  initialRoughness: number;
  physicalScale?: PhysicalScale;
}

const LIGHTING_PRESETS: Record<
  LightingPreset,
  {
    label: string;
    bg: number;
    envIntensity: number;
    ambientColor: number;
    ambientIntensity: number;
    keyColor: number;
    keyIntensity: number;
    fillColor: number;
    fillIntensity: number;
    rimColor: number;
    rimIntensity: number;
  }
> = {
  daylight: {
    label: 'Daylight 5500K',
    bg: 0xf7f7f5,
    envIntensity: 0.65,
    ambientColor: 0xffffff,
    ambientIntensity: 0.25,
    keyColor: 0xfffcf8,
    keyIntensity: 1.35,
    fillColor: 0xeef4ff,
    fillIntensity: 0.45,
    rimColor: 0xffffff,
    rimIntensity: 0.35,
  },
  warm: {
    label: 'Warm 3000K',
    bg: 0xf6f3ee,
    envIntensity: 0.55,
    ambientColor: 0xfff1dc,
    ambientIntensity: 0.25,
    keyColor: 0xffd9a8,
    keyIntensity: 1.45,
    fillColor: 0xfff0dd,
    fillIntensity: 0.4,
    rimColor: 0xffe4c4,
    rimIntensity: 0.3,
  },
  overcast: {
    label: 'Neutral Soft',
    bg: 0xf5f5f5,
    envIntensity: 0.85,
    ambientColor: 0xffffff,
    ambientIntensity: 0.45,
    keyColor: 0xffffff,
    keyIntensity: 0.65,
    fillColor: 0xffffff,
    fillIntensity: 0.45,
    rimColor: 0xffffff,
    rimIntensity: 0.2,
  },
};

export function CubePreview3D({
  adjustedCanvas,
  pbrCanvases,
  pbrTick = 0,
  renderTick,
  initialRoughness,
  physicalScale,
}: CubePreview3DProps) {
  const { t } = useI18n();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [geometryKind, setGeometryKind] = useState<PreviewGeometry>('cube');
  const [uvRepeat, setUvRepeat] = useState(2);
  const [roughness, setRoughness] = useState(
    Math.max(0.08, Math.min(0.96, initialRoughness))
  );
  const [pbrEnabled, setPbrEnabled] = useState(true);
  const [reliefSource, setReliefSource] = useState<ReliefSource>('both');
  const [normalStrength, setNormalStrength] = useState(0.6);
  const [lighting, setLighting] = useState<LightingPreset>('daylight');
  const [autoRotate, setAutoRotate] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  const hasNormalMap = Boolean(pbrCanvases?.normal);
  const hasHeightMap = Boolean(pbrCanvases?.height);
  const hasAnyPbrMap = Boolean(
    hasNormalMap ||
      pbrCanvases?.roughness ||
      hasHeightMap ||
      pbrCanvases?.metalness ||
      pbrCanvases?.ao ||
      pbrCanvases?.opacity
  );
  const activeRelief: ReliefSource =
    hasNormalMap && hasHeightMap
      ? reliefSource
      : hasNormalMap
        ? 'normal'
        : hasHeightMap
          ? 'height'
          : 'normal';

  // Compute true real-world aspect UV repeat so square tiles stay square on Wall & Sphere
  // and rectangular planks/tiles preserve their widthCm / heightCm proportions
  const tileAspect = physicalScale
    ? Math.max(0.15, Math.min(6, physicalScale.widthCm / Math.max(1, physicalScale.heightCm)))
    : 1;
  const surfaceAspect =
    geometryKind === 'plane' ? 2.55 / 1.95 : geometryKind === 'sphere' ? 2.0 : 1.0;
  const repeatX = uvRepeat * (surfaceAspect / tileAspect);
  const repeatY = uvRepeat;

  // Sync roughness when opening a different material
  useEffect(() => {
    setRoughness(Math.max(0.08, Math.min(0.96, initialRoughness)));
  }, [initialRoughness]);

  // Persistent Three.js scene refs
  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    mesh: THREE.Mesh;
    material: THREE.MeshStandardMaterial;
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
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    } catch {
      setWebglError('WebGL is unavailable in this browser context.');
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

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

    // Studio IBL environment (PMREM RoomEnvironment) for physically accurate PBR roughness & reflections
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
    keyLight.position.set(4.5, 6.2, 5.0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xeef4ff, LIGHTING_PRESETS.daylight.fillIntensity);
    fillLight.position.set(-5.0, 2.5, 3.0);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffffff, LIGHTING_PRESETS.daylight.rimIntensity);
    rimLight.position.set(0.5, 4.0, -5.5);
    scene.add(rimLight);

    // Subtle matte studio shadow catcher floor
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 18),
      new THREE.ShadowMaterial({ opacity: 0.05 })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -1.25;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
      metalness: 0.0,
    });

    const cubeGeo = new THREE.BoxGeometry(1.75, 1.75, 1.75);
    cubeGeo.setAttribute('uv2', cubeGeo.attributes.uv);
    const mesh = new THREE.Mesh(cubeGeo, material);
    mesh.castShadow = true;
    // Convex studio sample never needs self-shadowing (prevents normal-mapped shadow acne)
    mesh.receiveShadow = false;
    scene.add(mesh);

    const orbit = {
      theta: 0.68,
      phi: 1.14,
      radius: 4.95,
      targetTheta: 0.68,
      targetPhi: 1.14,
      targetRadius: 4.95,
    };

    sceneRef.current = {
      renderer,
      scene,
      camera,
      mesh,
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

    // Pointer orbit interaction
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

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
      if (sceneRef.current?.texture) {
        sceneRef.current.texture.dispose();
      }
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
  }, []);

  // Update geometry when switching Cube / Sphere / Wall Plane
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    state.mesh.geometry.dispose();
    if (geometryKind === 'cube') {
      const geo = new THREE.BoxGeometry(1.75, 1.75, 1.75);
      geo.setAttribute('uv2', geo.attributes.uv);
      state.mesh.geometry = geo;
      state.material.side = pbrEnabled && pbrCanvases?.opacity ? THREE.DoubleSide : THREE.FrontSide;
      state.mesh.position.y = 0;
    } else if (geometryKind === 'sphere') {
      // High-density sphere prevents thin battens/beams from tenting into triangles during displacement
      const geo = new THREE.SphereGeometry(1.18, 256, 160);
      geo.setAttribute('uv2', geo.attributes.uv);
      state.mesh.geometry = geo;
      state.material.side = pbrEnabled && pbrCanvases?.opacity ? THREE.DoubleSide : THREE.FrontSide;
      state.mesh.position.y = 0;
    } else {
      // High-density 384×384 wall plane keeps narrow vertical beams flat-topped & architectural
      const geo = new THREE.PlaneGeometry(2.55, 1.95, 384, 384);
      geo.setAttribute('uv2', geo.attributes.uv);
      state.mesh.geometry = geo;
      state.material.side = THREE.DoubleSide;
      state.mesh.position.y = 0;
    }
    state.material.needsUpdate = true;
  }, [geometryKind, pbrEnabled, pbrCanvases?.opacity]);

  // Update lighting preset
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    const preset = LIGHTING_PRESETS[lighting];
    state.scene.background = new THREE.Color(preset.bg);
    state.scene.environmentIntensity = preset.envIntensity;
    state.ambient.color.setHex(preset.ambientColor);
    state.ambient.intensity = preset.ambientIntensity;
    state.keyLight.color.setHex(preset.keyColor);
    state.keyLight.intensity = preset.keyIntensity;
    state.fillLight.color.setHex(preset.fillColor);
    state.fillLight.intensity = preset.fillIntensity;
    state.rimLight.color.setHex(preset.rimColor);
    state.rimLight.intensity = preset.rimIntensity;
  }, [lighting]);

  // Update surface roughness, normal relief & repeat-damped vertex displacement strength
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    // When roughnessMap is active, Three.js multiplies material.roughness * roughnessMap
    const usingRoughnessMap = Boolean(pbrEnabled && pbrCanvases?.roughness);
    const usingMetalnessMap = Boolean(pbrEnabled && pbrCanvases?.metalness);
    const usingOpacityMap = Boolean(pbrEnabled && pbrCanvases?.opacity);
    const usingDisplacement = Boolean(
      pbrEnabled &&
        hasHeightMap &&
        geometryKind !== 'cube' &&
        (activeRelief === 'height' || activeRelief === 'both')
    );
    const clampedDepth = Math.min(1.0, normalStrength);
    const repeatDamping = 1 / Math.sqrt(Math.max(1, Math.max(repeatX, repeatY)));
    const dispScale = usingDisplacement ? 0.028 * clampedDepth * repeatDamping : 0;

    state.material.roughness = usingRoughnessMap ? 1.0 : roughness;
    state.material.metalness = usingMetalnessMap
      ? 1.0
      : usingRoughnessMap
        ? 0.0
        : roughness < 0.22
          ? 0.12
          : 0.02;
    state.material.alphaTest = usingOpacityMap ? 0.5 : 0;
    state.material.aoMapIntensity = 0.75;
    state.material.normalScale.set(normalStrength, normalStrength);
    state.material.bumpScale = 0.035 * normalStrength;
    state.material.displacementScale = dispScale;
    state.material.displacementBias = -0.5 * dispScale;
    state.material.needsUpdate = true;
  }, [
    roughness,
    normalStrength,
    pbrEnabled,
    pbrCanvases?.roughness,
    pbrCanvases?.metalness,
    pbrCanvases?.opacity,
    hasHeightMap,
    geometryKind,
    activeRelief,
    repeatX,
    repeatY,
  ]);

  // Bind / refresh live PBR companion maps (Normal, Roughness, Height/Displacement) in linear color space
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;

    const maxAniso = Math.min(8, state.renderer.capabilities.getMaxAnisotropy());
    const bindLinearMap = (
      currentTex: THREE.CanvasTexture | null,
      sourceCanvas: HTMLCanvasElement | null | undefined,
      enabled: boolean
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
        tex.repeat.set(repeatX, repeatY);
        tex.needsUpdate = true;
        return tex;
      }
      currentTex.repeat.set(repeatX, repeatY);
      currentTex.needsUpdate = true;
      return currentTex;
    };

    const useNormal = pbrEnabled && hasNormalMap && (activeRelief === 'normal' || activeRelief === 'both');
    const useDisplacement =
      pbrEnabled &&
      hasHeightMap &&
      geometryKind !== 'cube' &&
      (activeRelief === 'height' || activeRelief === 'both');
    // When previewing Height-only mode, bind bumpMap alongside displacementMap so fragment shading
    // also comes strictly from the Height map (matches Enscape Displacement mode honestly).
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
    state.aoTex = bindLinearMap(state.aoTex, pbrCanvases?.ao, pbrEnabled);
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
    pbrEnabled,
    hasNormalMap,
    hasHeightMap,
    activeRelief,
    repeatX,
    repeatY,
    pbrTick,
    geometryKind,
  ]);

  // Bind / refresh live adjusted canvas texture & physical aspect UV repeat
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
  }, [adjustedCanvas, repeatX, repeatY, renderTick]);

  const handleResetOrbit = () => {
    const state = sceneRef.current;
    if (!state) return;
    state.orbit.targetTheta = 0.68;
    state.orbit.targetPhi = 1.14;
    state.orbit.targetRadius = 4.95;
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

      {/* Top-Left Subtle Hint */}
      <div className="pointer-events-none absolute top-3 left-3.5 rounded-full border border-[#eaeae7] bg-white/85 px-2.5 py-1 text-[11px] text-[#5c5c58] backdrop-blur-xs">
        {t.inspector.orbitHint}
      </div>

      {/* Top-Right Relief Source, PBR Toggle, Turntable & Reset */}
      <div className="absolute top-3 right-3.5 flex items-center gap-1.5">
        {pbrEnabled && hasNormalMap && hasHeightMap && (
          <div className="flex items-center rounded-md border border-[#eaeae7] bg-white/90 p-0.5 backdrop-blur-xs">
            {(
              [
                {
                  id: 'normal',
                  label: t.inspector.reliefSourceNormal,
                  title: t.inspector.reliefSourceNormalTitle,
                },
                {
                  id: 'height',
                  label: t.inspector.reliefSourceHeight,
                  title: t.inspector.reliefSourceHeightTitle,
                },
                {
                  id: 'both',
                  label: t.inspector.reliefSourceBoth,
                  title: t.inspector.reliefSourceBothTitle,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setReliefSource(opt.id)}
                title={opt.title}
                className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium transition-colors ${
                  reliefSource === opt.id
                    ? 'bg-[#141414] text-white'
                    : 'text-[#5c5c58] hover:text-[#141414]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
        {hasAnyPbrMap && (
          <button
            type="button"
            onClick={() => setPbrEnabled((v) => !v)}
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

      {/* Bottom 3D Studio Controls (compact single-row fit for 13" laptops) */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 border-t border-[#eaeae7] bg-white px-3 py-2">
        {/* Geometry Picker */}
        <div className="flex shrink-0 items-center gap-1">
          {(
            [
              { id: 'cube', label: t.inspector.geomCube, icon: Box },
              { id: 'sphere', label: t.inspector.geomSphere, icon: Circle },
              { id: 'plane', label: t.inspector.geomWall, icon: Square },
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
                  : t.inspector.lightNeutral}
            </button>
          ))}
        </div>

        {/* Roughness OR Normal Relief Preview Slider */}
        {pbrEnabled && (pbrCanvases?.normal || pbrCanvases?.height) ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="whitespace-nowrap text-[11px] font-medium text-[#8a8a84]">
              {t.inspector.normalStrengthLabel}
            </span>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={normalStrength}
              onChange={(e) => setNormalStrength(Number(e.target.value))}
              className="studio-slider w-16"
              aria-label={t.inspector.normalStrengthLabel}
            />
            <span className="w-6 text-right text-[11px] text-[#5c5c58] tabular-nums">
              {normalStrength.toFixed(1)}
            </span>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="whitespace-nowrap text-[11px] font-medium text-[#8a8a84]">
              {t.inspector.roughnessLabel}
            </span>
            <input
              type="range"
              min={0.08}
              max={0.96}
              step={0.02}
              value={roughness}
              onChange={(e) => setRoughness(Number(e.target.value))}
              className="studio-slider w-16"
              aria-label={t.inspector.roughnessLabel}
            />
            <span className="w-6 text-right text-[11px] text-[#5c5c58] tabular-nums">
              {roughness.toFixed(2)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
