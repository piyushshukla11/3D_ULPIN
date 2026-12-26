import { useMemo, useState } from 'react';
import { INVENTED, REAL } from '../data/exampleStoreys.js';
import { allocateULPIN, proposeUnits } from '../mock/api.js';
import { failureName } from '../utils/registryClient.js';
import { isRight, storeyRequest } from '../utils/storeyRequest.js';

const STOREYS = {
  real: { name: 'Real storey in Switzerland, never seen by the model', storey: REAL,
    source: 'Swiss Dwellings v3.0.0 by Archilyse AG, CC BY 4.0' },
  invented: { name: 'Invented storey with a landing, stairs and a lift', storey: INVENTED, source: 'Drawn for this page' },
};
const FILLS = ['#ededed', '#8f8f8f', '#c4c4c4', '#666666', '#dadada', '#a8a8a8'];
const small = { fontSize: '11px', color: 'var(--text-secondary)' };
const UNSURE = 0.5;

function Plan({ storey, shows, flatOf }) {
  const points = storey.rooms.flatMap(r => r.polygon);
  const [x0, x1] = [Math.min(...points.map(p => p[0])), Math.max(...points.map(p => p[0]))];
  const [y0, y1] = [Math.min(...points.map(p => p[1])), Math.max(...points.map(p => p[1]))];
  const path = (ring) => ring.map(([x, y]) => `${x - x0},${y1 - y}`).join(' ');
  return (
    <svg viewBox={`-0.3 -0.3 ${x1 - x0 + 0.6} ${y1 - y0 + 0.6}`} role="img" aria-label="Floor plan"
         style={{ width: '100%', maxHeight: '260px', background: '#0d0d0d', borderRadius: '6px' }}>
      {storey.rooms.map(r => {
        const flat = flatOf?.[r.room_id];
        const [cx, cy] = [0, 1].map(k => (Math.min(...r.polygon.map(p => p[k])) + Math.max(...r.polygon.map(p => p[k]))) / 2);
        const fill = flat === undefined ? '#1f1f1f' : FILLS[flat % FILLS.length];
        return (
          <g key={r.room_id}>
            <polygon points={path(r.polygon)} fill={fill} stroke="#4a4a4a" strokeWidth="0.05" strokeDasharray={flatOf && flat === undefined ? '0.25 0.15' : undefined} />
            {shows.labels && (
              <text x={cx - x0} y={y1 - cy} fontSize="0.5" textAnchor="middle" dominantBaseline="middle"
                    fill={flat === undefined || [1, 3].includes(flat % FILLS.length) ? '#f2f2f2' : '#141414'}>{r.label}</text>
            )}
          </g>
        );
      })}
      {shows.doors && storey.doors.map((d, k) => <polygon key={k} points={path(d)} fill="#ffffff" />)}
    </svg>
  );
}

/** M3: which rooms form a flat? A model proposes, a person approves, and only then does a flat get an ID. */
export function FlatFinder({ ulpin, building }) {
  const [which, setWhich] = useState('real');
  const [shows, setShows] = useState({ labels: true, doors: true });
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState(null);
  const [person, setPerson] = useState('');
  const [ids, setIds] = useState({});
  const [busy, setBusy] = useState(false);
  const { storey, source } = STOREYS[which];

  const reset = () => { setAnswer(null); setError(null); setIds({}); };
  const flats = useMemo(() => (answer?.units || []).filter(u => u.kind === 'U'), [answer]);
  const flatOf = useMemo(() => answer && Object.fromEntries(flats.flatMap((u, k) => u.rooms.map(id => [id, k]))), [answer, flats]);
  const trueFlats = new Set(storey.rooms.map(r => r.flat).filter(Boolean)).size;

  const run = async (work) => {
    setBusy(true);
    setError(null);
    try { await work(); } catch (e) { setError(e); }
    setBusy(false);
  };
  const propose = () => run(async () => { reset(); setAnswer(await proposeUnits(storeyRequest(storey, shows))); });
  const register = (unit) => run(async () => {
    const made = await allocateULPIN({ parent_ulpin: ulpin, building_seq: building, cls: 'U', data_provenance: 'SYNTHETIC', geometry: unit.geometry,
      proposed_by: unit.proposed_by, approved_by: person });
    setIds(old => ({ ...old, [unit.unit_id]: made }));
  });

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', alignItems: 'center', fontSize: '12px' }}>
        <select aria-label="Storey" className="input-search" style={{ fontSize: '12px', padding: '6px 10px' }} value={which} onChange={e => { setWhich(e.target.value); reset(); }}>
          {Object.entries(STOREYS).map(([key, s]) => <option key={key} value={key}>{s.name}</option>)}
        </select>
        {[['labels', 'The plan names the rooms'], ['doors', 'The plan shows doors']].map(([key, name]) => (
          <label key={key} style={{ display: 'flex', gap: '6px', alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={shows[key]} onChange={e => { setShows({ ...shows, [key]: e.target.checked }); reset(); }} />{name}
          </label>
        ))}
        <button className="btn btn-primary" onClick={propose} disabled={busy} style={{ fontSize: '12px' }}>{busy ? 'Working…' : 'Find the flats'}</button>
      </div>
      <div style={{ marginTop: '10px' }}><Plan storey={storey} shows={shows} flatOf={flatOf} /></div>
      <div style={{ ...small, marginTop: '4px' }}>{storey.rooms.length} rooms. Source: {source}.</div>

      {error && <div className="card" role="alert" style={{ marginTop: '10px', fontSize: '12px' }}>
        <span className="badge badge-invalid">{failureName(error)}</span> {error.message}</div>}

      {answer && (
        <div className="card anim-fade-in" style={{ marginTop: '10px', fontSize: '12px' }}>
          <div>{answer.note}</div>
          <div style={{ ...small, margin: '4px 0 8px' }}>
            In truth this storey has {trueFlats} flats. The model found {flats.filter(u => isRight(u, storey)).length} of them exactly.
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '6px' }}>
            <input aria-label="Your name" className="input-search" style={{ fontSize: '12px', padding: '6px 10px', flex: 1 }} value={person}
                   onChange={e => setPerson(e.target.value)} placeholder="Your name, to approve a proposal" />
          </div>
          {flats.map((u, k) => (
            <div key={u.unit_id} style={{ display: 'flex', gap: '10px', alignItems: 'center', padding: '6px 0', borderTop: '1px solid var(--border)' }}>
              <span style={{ width: '14px', height: '14px', borderRadius: '3px', background: FILLS[k % FILLS.length], flexShrink: 0 }} />
              <span style={{ flex: 1 }}>
                <strong>Flat {k + 1}</strong>: {u.rooms.length} rooms, {u.floor_area_m2.toFixed(1)} m²
                <div style={small}>
                  {u.confidence == null ? 'No confidence: this kind of plan was never measured.'
                    : `Such proposals were exactly right in ${(100 * u.confidence).toFixed(0)}% of cases.${u.confidence < UNSURE ? ' Probably wrong.' : ''}`}
                </div>
                {ids[u.unit_id] && <div className="mono" style={{ fontSize: '11px' }}>{ids[u.unit_id].rid} · public ID {ids[u.unit_id].public_id}</div>}
              </span>
              <button className="btn" disabled={busy || Boolean(ids[u.unit_id])} onClick={() => register(u)} style={{ fontSize: '11px' }}>
                {ids[u.unit_id] ? 'Registered' : 'Approve and register'}
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
