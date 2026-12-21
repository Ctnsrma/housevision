/**
 * Finish catalog (FR-EDT-34). PLACEHOLDER: names and colours only, until estimation-svc owns the priced catalog
 * (FR-EST). Layouts store the id, so ids must stay stable; retire one by leaving it here and hiding it in the UI.
 */
export type Surface = 'floor' | 'exteriorWall' | 'interiorWall' | 'roof';
export interface Material { id: string; name: string; surfaces: readonly Surface[]; color: string }

export const MATERIALS: readonly Material[] = [
  { id: 'vitrified-tile', name: 'Vitrified tile', surfaces: ['floor'], color: '#dcd8cf' },
  { id: 'ceramic-tile', name: 'Ceramic tile, anti-skid', surfaces: ['floor'], color: '#c3d3d6' },
  { id: 'marble', name: 'Marble', surfaces: ['floor'], color: '#ece9e4' },
  { id: 'granite', name: 'Granite', surfaces: ['floor'], color: '#8c8a88' },
  { id: 'kota-stone', name: 'Kota stone', surfaces: ['floor'], color: '#8d9a8a' },
  { id: 'wood-laminate', name: 'Wooden laminate', surfaces: ['floor'], color: '#b98a5a' },
  { id: 'plaster-cream', name: 'Plaster, cream paint', surfaces: ['exteriorWall', 'interiorWall'], color: '#efe4c8' },
  { id: 'plaster-white', name: 'Plaster, white paint', surfaces: ['exteriorWall', 'interiorWall'], color: '#f5f4f0' },
  { id: 'plaster-sage', name: 'Plaster, sage paint', surfaces: ['exteriorWall', 'interiorWall'], color: '#bccab4' },
  { id: 'exposed-brick', name: 'Exposed brick', surfaces: ['exteriorWall', 'interiorWall'], color: '#b0644a' },
  { id: 'stone-cladding', name: 'Stone cladding', surfaces: ['exteriorWall'], color: '#9b9384' },
  { id: 'clay-roof-tile', name: 'Clay roof tile', surfaces: ['roof'], color: '#b4583a' },
  { id: 'white-roof-tile', name: 'Heat-reflective white tile', surfaces: ['roof'], color: '#eeeeea' },
  { id: 'cement-roof', name: 'Cement finish', surfaces: ['roof'], color: '#9c958a' },
];
const BY_ID = new Map(MATERIALS.map(m => [m.id, m]));
export const material = (id: string | undefined): Material | undefined => (id === undefined ? undefined : BY_ID.get(id));
export const materialsFor = (s: Surface) => MATERIALS.filter(m => m.surfaces.includes(s));
