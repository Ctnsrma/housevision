import { useLayoutEffect, useMemo } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { Layout } from '@housevision/design-engine';
import { buildModel, type Box } from '../../entities/design/model3d';
import hero from './hero-layout.json';

/** Dusk colours: the walls catch the last light, the slabs glow from the rooms' lamps. */
const HORIZON = '#1f3b58';
const TINT: Partial<Record<Box['kind'], { color: string; emissive?: string; intensity?: number }>> = {
  wall: { color: '#f1ebe1' },
  parapet: { color: '#e4ddd1' },
  roof: { color: '#5d646c' },
  floor: { color: '#f2c98f', emissive: '#ffb066', intensity: 0.55 },
  step: { color: '#cdbfa8' },
  item: { color: '#b89a78' },
};

function House({ layout }: { layout: Layout }) {
  const model = useMemo(() => buildModel(layout), [layout]);
  const geometry = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const materials = useMemo(() => {
    const m = new Map<Box['kind'], THREE.MeshStandardMaterial>();
    for (const [kind, t] of Object.entries(TINT) as [Box['kind'], NonNullable<(typeof TINT)[Box['kind']]>][]) {
      m.set(kind, new THREE.MeshStandardMaterial({ color: t.color, roughness: 0.85, emissive: t.emissive ?? '#000000', emissiveIntensity: t.intensity ?? 0 }));
    }
    return m;
  }, []);
  const [x0, y0, z0] = model.bounds.min, [x1, , z1] = model.bounds.max;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  // A warm lamp in the middle of each floor: its light leaves through the window and door openings.
  const levels = [...new Set(model.boxes.filter(b => b.kind === 'floor').map(b => b.center[1]))];
  return (
    <group position={[-cx, -y0, -cz]}>
      {model.boxes.map(b => (
        <mesh key={b.id} geometry={geometry} material={materials.get(b.kind) ?? materials.get('wall')} position={b.center} scale={b.size} castShadow receiveShadow />
      ))}
      {levels.map(y => <pointLight key={y} position={[cx, y + 4, cz]} intensity={60} distance={40} decay={1.6} color="#ffb46b" />)}
      {/* Paving round the house, fading into the horizon through the fog. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, -0.5, cz]} receiveShadow>
        <circleGeometry args={[Math.max(x1 - x0, z1 - z0) * 60, 64]} />
        <meshStandardMaterial color="#233142" roughness={1} />
      </mesh>
    </group>
  );
}

/** Moves the picture, not the camera: the house sits right of centre while it turns about its own middle. */
function ShiftRight({ by }: { by: number }) {
  const { camera, size } = useThree();
  useLayoutEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    cam.setViewOffset(size.width, size.height, -size.width * by, 0, size.width, size.height);
    cam.updateProjectionMatrix();
    return () => { cam.clearViewOffset(); cam.updateProjectionMatrix(); };
  }, [camera, size, by]);
  return null;
}

/**
 * The landing page's hero: a real HouseVision design (scripts/hero-layout.ts), at dusk, turning slowly.
 * Decorative: hidden from assistive technology, no pointer input (the page scrolls normally over it), and still
 * when the visitor prefers reduced motion (WCAG 2.3.3).
 */
export default function HeroScene({ still, shift = 0.1 }: { still: boolean; shift?: number }) {
  const layout = (hero as { layout: Layout }).layout;
  const span = Math.max(layout.plot.width, layout.plot.depth);
  return (
    <Canvas shadows dpr={[1, 1.75]} camera={{ position: [span * 1.95, span * 0.3, span * 2.3], fov: 30, near: 1, far: 6000 }}
      gl={{ antialias: true, alpha: true, toneMapping: THREE.ACESFilmicToneMapping }} aria-hidden="true" tabIndex={-1} style={{ pointerEvents: 'none' }}>
      {/* No background: the sky is the page's own gradient behind a transparent canvas. */}
      <fog attach="fog" args={[HORIZON, span * 3.2, span * 12]} />
      <ShiftRight by={shift} />
      <hemisphereLight args={['#b9d6ff', '#2a3340', 0.9]} />
      <directionalLight position={[span * 0.6, span * 0.5, span * 1.4]} intensity={0.55} color="#ffe2c4" />
      {/* Low sun behind and to the side: a warm rim along the walls, as in the last minutes of daylight. */}
      <directionalLight position={[-span, span * 0.35, -span * 0.6]} intensity={1.1} color="#ffa46b" castShadow shadow-mapSize={[1024, 1024]} />
      <directionalLight position={[span, span, span]} intensity={0.35} color="#bcd4ff" />
      <House layout={layout} />
      <OrbitControls enableRotate={false} enableZoom={false} enablePan={false} autoRotate={!still} autoRotateSpeed={0.45} target={[0, 8, 0]} />
    </Canvas>
  );
}
