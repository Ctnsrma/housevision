import { useEffect, useState, type FormEvent } from 'react';
import { useSaveSite, useSite, type Side } from '../entities/requirement';
import { describeError } from '../shared/api';
import { Alert, Button, Spinner, TextField } from '../shared/ui';

const SIDES: Side[] = ['front', 'rear', 'left', 'right'];

/** FR-SITE-01, 02: orientation and road sides, which the generator uses for the entrance, light and Vastu. */
export function SiteForm({ projectId, editable }: { projectId: string; editable: boolean }) {
  const site = useSite(projectId);
  const save = useSaveSite(projectId);
  const [north, setNorth] = useState('0');
  const [roads, setRoads] = useState<Side[]>(['front']);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (site.data) { setNorth(String(site.data.northDeg)); setRoads(site.data.roadSides); }
  }, [site.data]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    const n = Number(north);
    if (!(n >= 0 && n < 360)) { setError('North must be from 0 to 359 degrees'); return; }
    if (!roads.length) { setError('Choose at least one road side'); return; }
    setError(undefined);
    try { await save.mutateAsync({ northDeg: n, roadSides: roads }); setSaved(true); } catch (err) { setError(describeError(err)); }
  }
  if (site.isPending) return <Spinner label="Loading site" />;
  return (
    <form onSubmit={submit} noValidate className="site-form">
      {!site.data && <Alert tone="info">No site details yet. Until you add them, designs assume the road is at the front.</Alert>}
      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="success">Site saved.</Alert>}
      <fieldset disabled={!editable || save.isPending}>
        <legend>Site</legend>
        <TextField label="North, degrees clockwise from the plot's rear" type="number" min={0} max={359} value={north} onChange={e => setNorth(e.target.value)}
          hint="0 means the rear of the plot faces north." />
        <div className="checks" role="group" aria-label="Sides that face a road">
          {SIDES.map(s => (
            <label key={s}><input type="checkbox" checked={roads.includes(s)} onChange={e => setRoads(e.target.checked ? [...roads, s] : roads.filter(x => x !== s))} /> Road at the {s}</label>
          ))}
        </div>
        {editable && <Button type="submit" variant="secondary" busy={save.isPending}>Save site</Button>}
      </fieldset>
    </form>
  );
}
