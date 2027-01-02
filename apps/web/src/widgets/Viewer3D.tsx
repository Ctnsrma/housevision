import { useEffect, useMemo, useRef, useState, type ComponentRef, type MouseEvent as ReactMouseEvent } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import type { Layout } from '@housevision/design-engine';
import {
  buildModel, cutView, eye, lineCut, planCut, sectionPlane, sectionThrough, startPose, visibleBoxes, walkStep,
  type Box, type Model3D, type Pose, type Section, type SectionMode, type WalkInput,
} from '../entities/design/model3d';
import { FloorPlan } from '../entities/design';
import { hasWebGL2 } from '../shared/lib/webgl';
import { Alert, Button } from '../shared/ui';

/** Camera presets (FR-EDT-03). Front is the road side of the plot. */
export type Preset = '3d' | 'top' | 'front' | 'rear' | 'left' | 'right';
const PRESETS: { id: Preset; label: string }[] = [
  { id: '3d', label: '3D view' }, { id: 'top', label: 'Top' }, { id: 'front', label: 'Front' },
  { id: 'rear', label: 'Rear' }, { id: 'left', label: 'Left' }, { id: 'right', label: 'Right' },
];
type View = { position: [number, number, number]; target: [number, number, number] };

/** Camera position for a preset, from the model bounds: far enough to frame the whole plot. */
export function presetCamera(p: Preset, m: Model3D): View {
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
  /** The view to keep when the camera is replaced (perspective <-> orthographic). */
  const last = useRef<View>(presetCamera('3d', m));
  const look = (v: View) => {
    const c = controls.current;
    if (!c) return;
    c.object.position.set(...v.position);
    c.target.set(...v.target);
    c.update();
  };
  const remember = () => {
    const c = controls.current;
    if (c) last.current = { position: c.object.position.toArray() as View['position'], target: c.target.toArray() as View['target'] };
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
    const cam = c.object;
    if (cam instanceof THREE.OrthographicCamera) { cam.zoom /= factor; cam.updateProjectionMatrix(); c.update(); return; }
    const offset = cam.position.clone().sub(c.target).multiplyScalar(factor);
    cam.position.copy(c.target).add(offset);
    c.update();
  };
  return { controls, last, look, remember, apply: (p: Preset) => look(presetCamera(p, m)), rotate, zoom };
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
        <meshStandardMaterial color="#33453a" />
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

/** Perspective or orthographic (FR-EDT-06), starting from the view the other camera had. */
function Camera({ ortho, start, model }: { ortho: boolean; start: View; model: Model3D }) {
  const { size } = useThree();
  if (!ortho) return <PerspectiveCamera makeDefault fov={40} position={start.position} near={0.5} far={5000} />;
  const [x0, y0, z0] = model.bounds.min, [x1, y1, z1] = model.bounds.max;
  const span = Math.max(x1 - x0, z1 - z0, y1 - y0) * 1.3;
  return <OrthographicCamera makeDefault position={start.position} zoom={Math.min(size.width, size.height) / span} near={-5000} far={5000} />;
}

/** Eye-level walking (FR-EDT-05): the camera follows the pose; keys and buttons change it. */
function Walker({ pose, input, plot, onMove }: { pose: Pose; input: React.RefObject<WalkInput>; plot: Layout['plot']; onMove: (p: Pose) => void }) {
  const { camera } = useThree();
  const cur = useRef(pose);
  useEffect(() => { cur.current = pose; }, [pose]);
  useFrame((_, dt) => {
    const i = input.current;
    if (i && (i.forward || i.strafe || i.turn)) { cur.current = walkStep(cur.current, i, Math.min(dt, 0.1), plot); onMove(cur.current); }
    const e = eye(cur.current);
    camera.position.set(...e.position);
    camera.lookAt(...e.target);
  });
  return null;
}

const SECTION_LABEL: Record<SectionMode, string> = {
  none: 'No cut', horizontal: 'Plan cut (from above)', across: 'Section across (from the front)', along: 'Section along (from the side)', line: 'Along a line you choose',
};
const KEYS: Record<string, Partial<WalkInput>> = {
  ArrowUp: { forward: 1 }, w: { forward: 1 }, ArrowDown: { forward: -1 }, s: { forward: -1 },
  ArrowLeft: { turn: 1 }, ArrowRight: { turn: -1 }, a: { strafe: -1 }, d: { strafe: 1 }, q: { turn: 1 }, e: { turn: -1 },
};

/**
 * 3D view of a layout document (HLD 5): orbit with the mouse or touch, or with the buttons; perspective or
 * orthographic; cut sections, along any line too; walk through at eye level. Without WebGL it falls back to the 2D plan.
 */
/**
 * FR-EXP-12, 15: the view as it is on screen, as a PNG, with a band under it saying what it is, when it was made and that
 * it is preliminary. Made in the browser: nothing to wait for and nothing stored.
 */
export function savePng(canvas: HTMLCanvasElement, caption: string, now = new Date()) {
  const band = 46;
  const out = document.createElement('canvas');
  out.width = canvas.width; out.height = canvas.height + band;
  const g = out.getContext('2d');
  if (!g) return;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, out.width, out.height);
  g.drawImage(canvas, 0, 0);
  g.fillStyle = '#222222'; g.font = '600 14px system-ui, sans-serif';
  g.fillText(caption, 10, canvas.height + 19);
  g.fillStyle = '#5a5a5a'; g.font = '12px system-ui, sans-serif';
  g.fillText(`Exported ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC. Preliminary design for discussion only, not for construction.`, 10, canvas.height + 37);
  const a = document.createElement('a');
  a.href = out.toDataURL('image/png');
  a.download = `${caption.split(':')[0].replace(/[^\w -]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'design'}-3d.png`;
  a.click();
}

export default function Viewer3D({ layout, caption = 'HouseVision design' }: { layout: Layout; caption?: string }) {
  const canvasBox = useRef<HTMLDivElement>(null);
  const [roof, setRoof] = useState(true);
  const [items, setItems] = useState(true);
  const [ortho, setOrtho] = useState(false);
  const [section, setSection] = useState<Section>({ mode: 'none', position: 0.5 });
  const [walking, setWalking] = useState<Pose | null>(null);
  const [picking, setPicking] = useState<{ x: number; y: number } | 'first' | null>(null);
  const walkInput = useRef<WalkInput>({ forward: 0, strafe: 0, turn: 0 });
  const model = useMemo(() => buildModel(layout, { roof: roof && !walking, items }), [layout, roof, items, walking]);
  const plane = useMemo(() => {
    const p = sectionPlane(section, model.bounds);
    return p ? new THREE.Plane(new THREE.Vector3(...p.normal), p.constant) : null;
  }, [section, model.bounds]);
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set());
  // Walking shows the floor being walked on and those below it, so the ceiling above does not hide the view.
  const boxes = useMemo(() => {
    const shown = visibleBoxes(model, hidden);
    return walking ? shown.filter(b => b.level <= walking.level) : shown;
  }, [model, hidden, walking]);
  const toggleFloor = (level: number, show: boolean) => setHidden(prev => {
    const next = new Set(prev);
    if (show) next.delete(level); else next.add(level);
    return next;
  });
  const rig = useRig(model);
  const webgl = useMemo(hasWebGL2, []);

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
  const switchCamera = (next: boolean) => { rig.remember(); setOrtho(next); };
  const startWalk = () => { rig.remember(); setOrtho(false); setWalking(startPose(layout, floors.find(l => !hidden.has(l)) ?? 0)); };
  const stopWalk = () => { setWalking(null); walkInput.current = { forward: 0, strafe: 0, turn: 0 }; };
  const nudge = (i: Partial<WalkInput>, seconds = 0.6) => setWalking(p => (p ? walkStep(p, { forward: 0, strafe: 0, turn: 0, ...i }, seconds, layout.plot) : p));
  const onKey = (down: boolean) => (e: React.KeyboardEvent) => {
    if (!walking) return;
    const k = KEYS[e.key] ?? KEYS[e.key.toLowerCase()];
    if (!k) { if (down && e.key === 'Escape') stopWalk(); return; }
    e.preventDefault();
    walkInput.current = { ...walkInput.current, ...Object.fromEntries(Object.entries(k).map(([key, v]) => [key, down ? v : 0])) };
  };
  const line = section.mode === 'line' ? lineCut(section, model.bounds) : null;
  const pickOnPlan = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!picking) return;
    const svg = e.currentTarget.querySelector('svg');
    const m = svg?.getScreenCTM?.();
    const p = m ? new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()) : { x: e.clientX, y: e.clientY };
    const at = { x: Math.max(0, Math.min(layout.plot.width, p.x)), y: Math.max(0, Math.min(layout.plot.depth, layout.plot.depth - p.y)) };
    if (picking === 'first') { setPicking(at); return; }
    if (Math.hypot(at.x - picking.x, at.y - picking.y) < 1) return; // the same point twice draws no line
    setSection(sectionThrough(picking, at, model.bounds));
    setPicking(null);
  };
  const view = cutView(section, model.bounds);

  return (
    <div className="viewer">
      <div ref={canvasBox} className={`viewer-canvas${walking ? ' walking' : ''}`} role="img" tabIndex={walking ? 0 : -1} onKeyDown={onKey(true)} onKeyUp={onKey(false)}
        aria-label={`3D model of the design, ${floors.length} floor(s)${walking ? ', walking at eye level' : ''}. A room list follows the controls.`}>
        <Canvas flat shadows gl={{ antialias: true, preserveDrawingBuffer: true }}>
          <Camera ortho={ortho && !walking} start={rig.last.current} model={model} />
          <ClippingOn />
          <color attach="background" args={['#16304d']} />
          {/* flat: no filmic tone mapping, so room colours match the 2D plan. */}
          <ambientLight intensity={0.45} />
          <directionalLight position={[60, 90, 40]} intensity={1.4} castShadow shadow-mapSize={[2048, 2048]}
            shadow-camera-left={-80} shadow-camera-right={80} shadow-camera-top={80} shadow-camera-bottom={-80}
            shadow-bias={-0.0004} shadow-normalBias={0.04} />
          <hemisphereLight args={['#ffffff', '#9fb38f', 0.3]} />
          <Ground model={model} />
          <Boxes model={model} boxes={boxes} plane={plane} />
          {walking
            ? <Walker pose={walking} input={walkInput} plot={layout.plot} onMove={setWalking} />
            : <OrbitControls key={ortho ? 'o' : 'p'} ref={rig.controls} makeDefault target={rig.last.current.target} maxPolarAngle={Math.PI / 2 - 0.02} enableDamping={false} />}
        </Canvas>
      </div>

      <div className="viewer-controls">
        {walking ? (
          <fieldset className="section-controls">
            <legend>Walking through</legend>
            <p className="hint">Click the view, then use the arrow keys or W A S D to walk and Q E to turn. Walls do not stop you. Esc stops.</p>
            <div className="button-row" role="group" aria-label="Walk">
              <Button variant="secondary" onClick={() => nudge({ forward: 1 })}>Forward</Button>
              <Button variant="secondary" onClick={() => nudge({ forward: -1 })}>Back</Button>
              <Button variant="secondary" onClick={() => nudge({ turn: 1 }, 0.6)}>Turn left</Button>
              <Button variant="secondary" onClick={() => nudge({ turn: -1 }, 0.6)}>Turn right</Button>
            </div>
            {floors.length > 1 && (
              <div className="button-row" role="group" aria-label="Floor">
                {floors.map(l => <Button key={l} variant="secondary" aria-pressed={walking.level === l} onClick={() => setWalking(startPose(layout, l))}>{l === 0 ? 'Ground floor' : `Floor ${l}`}</Button>)}
              </div>
            )}
            <Button onClick={stopWalk}>Stop walking</Button>
          </fieldset>
        ) : (
          <>
            <div role="group" aria-label="Camera" className="button-row">
              {PRESETS.map(p => <Button key={p.id} variant="secondary" onClick={() => rig.apply(p.id)}>{p.label}</Button>)}
              <Button variant="secondary" onClick={startWalk}>Walk through</Button>
              <Button variant="secondary" onClick={() => { const c = canvasBox.current?.querySelector('canvas'); if (c) savePng(c, caption); }}>Save image (PNG)</Button>
            </div>
            <div role="group" aria-label="Orbit and zoom" className="button-row">
              <Button variant="secondary" aria-label="Rotate left" onClick={() => rig.rotate(-20)}>⟲</Button>
              <Button variant="secondary" aria-label="Rotate right" onClick={() => rig.rotate(20)}>⟳</Button>
              <Button variant="secondary" aria-label="Zoom in" onClick={() => rig.zoom(0.8)}>+</Button>
              <Button variant="secondary" aria-label="Zoom out" onClick={() => rig.zoom(1.25)}>−</Button>
            </div>
            <fieldset className="section-controls">
              <legend>Projection</legend>
              <label className="inline"><input type="radio" name="projection" checked={!ortho} onChange={() => switchCamera(false)} /> Perspective</label>
              <label className="inline"><input type="radio" name="projection" checked={ortho} onChange={() => switchCamera(true)} /> Orthographic (true sizes, no vanishing point)</label>
            </fieldset>
          </>
        )}

        <fieldset className="section-controls">
          <legend>Section</legend>
          {(Object.keys(SECTION_LABEL) as SectionMode[]).map(m => (
            <label key={m} className="inline">
              <input type="radio" name="section" value={m} checked={section.mode === m}
                onChange={() => { setPicking(null); setSection({ mode: m, position: m === 'horizontal' ? planCut(0, model.bounds) : 0.5, ...(m === 'line' ? { angle: 30 } : {}) }); }} /> {SECTION_LABEL[m]}
            </label>
          ))}
          {section.mode !== 'none' && (
            <>
              <label htmlFor="cut-position">Cut position</label>
              <input id="cut-position" type="range" min={0} max={100} value={Math.round(section.position * 100)}
                onChange={e => setSection({ ...section, position: Number(e.target.value) / 100 })} aria-valuetext={`${Math.round(section.position * 100)} percent`} />
            </>
          )}
          {section.mode === 'line' && (
            <>
              <label htmlFor="cut-angle">Line direction</label>
              <input id="cut-angle" type="range" min={0} max={179} value={Math.round(section.angle ?? 0)}
                onChange={e => setSection({ ...section, angle: Number(e.target.value) })} aria-valuetext={`${Math.round(section.angle ?? 0)} degrees from the front edge`} />
              <div className={`section-pick${picking ? ' picking' : ''}`} onClick={pickOnPlan}>
                <FloorPlan layout={layout} level={walking?.level ?? floors[0]} compact title="Plan with the cut line">
                  {Y => (
                    <g className="cut-line">
                      {line?.ends && <line x1={line.ends[0].x} y1={Y(line.ends[0].y)} x2={line.ends[1].x} y2={Y(line.ends[1].y)} />}
                      {picking && picking !== 'first' && <circle cx={picking.x} cy={Y(picking.y)} r={0.6} />}
                    </g>
                  )}
                </FloorPlan>
              </div>
              <Button variant="secondary" onClick={() => setPicking(picking ? null : 'first')}>{picking ? 'Cancel picking' : 'Pick the line on the plan'}</Button>
              {picking && <p className="hint" role="status">{picking === 'first' ? 'Click the first point of the line on the plan.' : 'Now click the second point.'}</p>}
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
          {view && !walking && (
            <Button variant="secondary" onClick={() => { rig.remember(); setOrtho(true); rig.last.current = view; setTimeout(() => rig.look(view)); }}>
              Look straight at the cut
            </Button>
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
          <label className="inline"><input type="checkbox" checked={items} onChange={e => setItems(e.target.checked)} /> Furniture and fittings</label>
        </fieldset>
        {!walking && <p className="hint">Drag to orbit, scroll or pinch to zoom, right-drag to pan. Heights and wall thicknesses are indicative.</p>}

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
