import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { Layout } from '@housevision/design-engine';
import { buildModel, planCut, sectionPlane, visibleBoxes, type Box, type Model3D, type Section, type SectionMode } from '../entities/design/model3d';
import { FloorPlan } from '../entities/design';
import { hasWebGL2 } from '../shared/lib/webgl';
import { Alert, Button } from '../shared/ui';

/** Camera presets (FR-EDT-03). Front is the road side of the plot. */
export type Preset = '3d' | 'top' | 'front' | 'rear' | 'left' | 'right';
const PRESETS: { id: Preset; label: string }[] = [
  { id: '3d', label: '3D view' }, { id: 'top', label: 'Top' }, { id: 'front', label: 'Front' },
  { id: 'rear', label: 'Rear' }, { id: 'left', label: 'Left' }, { id: 'right', label: 'Right' },
];

/** Camera position for a preset, from the model bounds: far enough to frame the whole plot. */
export function presetCamera(p: Preset, m: Model3D): { position: [number, number, number]; target: [number, number, number] } {
  const [x0, y0, z0] = m.bounds.min, [x1, y1, z1] = m.bounds.max;
  const target: [number, number, number] = [(x0 + x1) / 2, (y0 + y1) / 3, (z0 + z1) / 2];
  const size = Math.max(x1 - x0, z1 - z0, y1 - y0);
  const d = size * 1.15;
  switch (p) {
    case 'top': return { position: [target[0], y1 + d, target[2] + 0.01], target };
    case 'front': return { position: [target[0], target[1] + size * 0.15, z1 + d], target };
    case 'rear': return { position: [target[0], target[1] + size * 0.15, z0 - d], target };
    case 'left': return { position: [x0 - d, target[1] + size * 0.15, target[2]], target };
    case 'right': return { position: [x1 + d, target[1] + size * 0.15, target[2]], target };
    default: return { position: [x1 + d * 0.55, y1 + d * 0.55, z1 + d * 0.75], target };
  }
}

/** Keeps the camera rig in one place so buttons, presets and the mouse all move the same controls. */
function useRig(m: Model3D) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const apply = (p: Preset) => {
    const c = controls.current;
    if (!c) return;
    const { position, target } = presetCamera(p, m);
    c.object.position.set(...position);
    c.target.set(...target);
    c.update();
  };
  const rotate = (deg: number) => {
    const c = controls.current;
    if (!c) return;
    const offset = c.object.position.clone().sub(c.target);
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(deg));
    c.object.position.copy(c.target).add(offset);
    c.update();
  };
  const zoom = (factor: number) => {
    const c = controls.current;
    if (!c) return;
    const offset = c.object.position.clone().sub(c.target).multiplyScalar(factor);
    c.object.position.copy(c.target).add(offset);
    c.update();
  };
  return { controls, apply, rotate, zoom };
}

function Boxes({ model, boxes, plane }: { model: Model3D; boxes: Box[]; plane: THREE.Plane | null }) {
  const geometry = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const materials = useMemo(() => {
    const byColor = new Map<string, THREE.MeshStandardMaterial>();
    for (const b of model.boxes) {
      if (!byColor.has(b.color)) byColor.set(b.color, new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.9, side: THREE.DoubleSide, clipShadows: true }));
    }
    return byColor;
  }, [model]);
  // Section planes apply to every material, shadows included (clipShadows), so removed parts cast none.
  useEffect(() => {
    for (const m of materials.values()) { m.clippingPlanes = plane ? [plane] : []; m.needsUpdate = true; }
  }, [materials, plane]);
  useEffect(() => () => { geometry.dispose(); for (const m of materials.values()) m.dispose(); }, [geometry, materials]);
  return (
    <group>
      {boxes.map(b => (
        <mesh key={b.id} geometry={geometry} material={materials.get(b.color)} position={b.center} scale={b.size} castShadow receiveShadow />
      ))}
    </group>
  );
}

function Ground({ model }: { model: Model3D }) {
  const [x0, , z0] = model.bounds.min, [x1, , z1] = model.bounds.max;
  return (
    <group>
      {/* Plot, slightly below the slabs, and a wider lawn around it. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(x0 + x1) / 2, -0.45, (z0 + z1) / 2]} receiveShadow>
        <planeGeometry args={[x1 - x0, z1 - z0]} />
        <meshStandardMaterial color="#e9e4d8" />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(x0 + x1) / 2, -0.5, (z0 + z1) / 2]}>
        <planeGeometry args={[(x1 - x0) * 4, (z1 - z0) * 4]} />
        <meshStandardMaterial color="#d6e3cc" />
      </mesh>
    </group>
  );
}

/** Section cuts need local clipping on the renderer. */
function ClippingOn() {
  const { gl } = useThree();
  useEffect(() => { gl.localClippingEnabled = true; }, [gl]);
  return null;
}

const SECTION_LABEL: Record<SectionMode, string> = { none: 'No cut', horizontal: 'Plan cut (from above)', across: 'Section across (from the front)', along: 'Section along (from the side)' };

/**
 * 3D view of a layout document (HLD 5): orbit with the mouse or touch, or with the buttons; cut sections with
 * clipping planes. Without WebGL it falls back to the 2D plan.
 */
export default function Viewer3D({ layout }: { layout: Layout }) {
  const [roof, setRoof] = useState(true);
  const [section, setSection] = useState<Section>({ mode: 'none', position: 0.5 });
  const model = useMemo(() => buildModel(layout, { roof }), [layout, roof]);
  const plane = useMemo(() => {
    const p = sectionPlane(section, model.bounds);
    return p ? new THREE.Plane(new THREE.Vector3(...p.normal), p.constant) : null;
  }, [section, model.bounds]);
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set());
  const boxes = useMemo(() => visibleBoxes(model, hidden), [model, hidden]);
  const toggleFloor = (level: number, show: boolean) => setHidden(prev => {
    const next = new Set(prev);
    if (show) next.delete(level); else next.add(level);
    return next;
  });
  const rig = useRig(model);
  const webgl = useMemo(hasWebGL2, []);
  const initial = presetCamera('3d', model);

  if (!webgl) {
    return (
      <div>
        <Alert tone="info">
          This browser cannot show 3D graphics (WebGL 2 is not available or is turned off), so the plan is shown instead.
        </Alert>
        <FloorPlan layout={layout} />
      </div>
    );
  }

  const floors = layout.floors.map(f => f.level).sort((a, b) => a - b);
  return (
    <div className="viewer">
      <div className="viewer-canvas" role="img" aria-label={`3D model of the design, ${floors.length} floor(s). A room list follows the controls.`}>
        <Canvas flat shadows camera={{ fov: 40, position: initial.position, near: 0.5, far: 5000 }} gl={{ antialias: true }}>
          <ClippingOn />
          <color attach="background" args={['#eef3f7']} />
          {/* flat: no filmic tone mapping, so room colours match the 2D plan. */}
          <ambientLight intensity={0.45} />
          <directionalLight position={[60, 90, 40]} intensity={1.4} castShadow shadow-mapSize={[2048, 2048]}
            shadow-camera-left={-80} shadow-camera-right={80} shadow-camera-top={80} shadow-camera-bottom={-80}
            shadow-bias={-0.0004} shadow-normalBias={0.04} />
          <hemisphereLight args={['#ffffff', '#9fb38f', 0.3]} />
          <Ground model={model} />
          <Boxes model={model} boxes={boxes} plane={plane} />
          <OrbitControls ref={rig.controls} makeDefault target={initial.target} maxPolarAngle={Math.PI / 2 - 0.02} enableDamping={false} />
        </Canvas>
      </div>

      <div className="viewer-controls">
        <div role="group" aria-label="Camera" className="button-row">
          {PRESETS.map(p => <Button key={p.id} variant="secondary" onClick={() => rig.apply(p.id)}>{p.label}</Button>)}
        </div>
        <div role="group" aria-label="Orbit and zoom" className="button-row">
          <Button variant="secondary" aria-label="Rotate left" onClick={() => rig.rotate(-20)}>⟲</Button>
          <Button variant="secondary" aria-label="Rotate right" onClick={() => rig.rotate(20)}>⟳</Button>
          <Button variant="secondary" aria-label="Zoom in" onClick={() => rig.zoom(0.8)}>+</Button>
          <Button variant="secondary" aria-label="Zoom out" onClick={() => rig.zoom(1.25)}>−</Button>
        </div>

        <fieldset className="section-controls">
          <legend>Section</legend>
          {(Object.keys(SECTION_LABEL) as SectionMode[]).map(m => (
            <label key={m} className="inline">
              <input type="radio" name="section" value={m} checked={section.mode === m}
                onChange={() => setSection({ mode: m, position: m === 'horizontal' ? planCut(0, model.bounds) : 0.5 })} /> {SECTION_LABEL[m]}
            </label>
          ))}
          {section.mode !== 'none' && (
            <>
              <label htmlFor="cut-position">Cut position</label>
              <input id="cut-position" type="range" min={0} max={100} value={Math.round(section.position * 100)}
                onChange={e => setSection({ ...section, position: Number(e.target.value) / 100 })} aria-valuetext={`${Math.round(section.position * 100)} percent`} />
            </>
          )}
          {section.mode === 'horizontal' && floors.length > 1 && (
            <div className="button-row">
              {floors.map(l => (
                <Button key={l} variant="secondary" onClick={() => setSection({ mode: 'horizontal', position: planCut(l, model.bounds) })}>
                  Cut {l === 0 ? 'ground' : `floor ${l}`}
                </Button>
              ))}
            </div>
          )}
        </fieldset>
        <fieldset className="section-controls">
          <legend>Show</legend>
          {floors.map(l => (
            <label key={l} className="inline">
              <input type="checkbox" checked={!hidden.has(l)} onChange={e => toggleFloor(l, e.target.checked)} /> {l === 0 ? 'Ground floor' : `Floor ${l}`}
            </label>
          ))}
          <label className="inline"><input type="checkbox" checked={roof} onChange={e => setRoof(e.target.checked)} /> Roof</label>
        </fieldset>
        <p className="hint">Drag to orbit, scroll or pinch to zoom, right-drag to pan. Heights and wall thicknesses are indicative.</p>

        <details>
          <summary>Rooms in this model</summary>
          {model.summary.map(f => (
            <div key={f.level}>
              <h3>{f.level === 0 ? 'Ground floor' : `Floor ${f.level}`}</h3>
              <ul>{f.rooms.map(r => <li key={r.id}>{r.label}, {r.area} sq ft</li>)}</ul>
            </div>
          ))}
        </details>
      </div>
    </div>
  );
}
