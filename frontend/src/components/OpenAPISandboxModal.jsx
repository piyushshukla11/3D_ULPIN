import { useState } from 'react';
import { allocateULPIN, verifyCandidateGeometry, getLineage, validateObject, addSurvey } from '../mock/api.js';
import { OBJECT_CLASSES } from '../utils/grammar.js';
import { boxSolid } from '../utils/geometry.js';
import { failureName } from '../utils/registryClient.js';
import { READ_ONLY_NOTE, useReadOnly } from '../utils/useReadOnly.js';
import { FlatFinder } from './FlatFinder.jsx';
import { SurveyForm, Tier } from './SurveyCheck.jsx';

const label = { fontSize: '11px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' };
const input = { width: '100%', fontSize: '12px', padding: '6px 10px' };
const START_BOX = { width: 10, depth: 8, height: 3, x: 0, y: 0, z: 0 };

function Field({ name, value, onChange, ...rest }) {
  return (
    <div>
      <label style={label}>{name}</label>
      <input className="input-search" style={input} value={value} onChange={e => onChange(e.target.value)} required {...rest} />
    </div>
  );
}

/** Size and position of a box-shaped unit, in metres. */
function BoxFields({ box, onChange }) {
  const names = { width: 'Width (m)', depth: 'Depth (m)', height: 'Height (m)', x: 'East (m)', y: 'North (m)', z: 'Floor level (m)' };
  return (
    <div style={{ gridColumn: 'span 2', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
      {Object.entries(names).map(([key, name]) => (
        <Field key={key} name={name} type="number" step="any" value={box[key]}
               onChange={v => onChange({ ...box, [key]: v === '' ? '' : Number(v) })} />
      ))}
    </div>
  );
}

function Failure({ error }) {
  if (!error) return null;
  return (
    <div className="card anim-fade-in" role="alert" style={{ marginTop: '16px', border: '1px solid var(--border)' }}>
      <span className="badge badge-invalid">{failureName(error)}</span>
      <div style={{ marginTop: '8px', fontSize: '12px' }}>{error.message}</div>
    </div>
  );
}

const Row = ({ name, children }) => (
  <div style={{ marginTop: '4px' }}><strong>{name}:</strong> <span className="mono" style={{ fontSize: '11px' }}>{children}</span></div>
);

/** Runs one request and keeps its answer or its error, never both. */
function useRequest(send) {
  const [state, setState] = useState({ loading: false, data: null, error: null });
  const run = async (...args) => {
    setState({ loading: true, data: null, error: null });
    try {
      setState({ loading: false, data: await send(...args), error: null });
    } catch (error) {
      setState({ loading: false, data: null, error });
    }
  };
  return { ...state, run };
}

export default function OpenAPISandboxModal({ onClose }) {
  const [tab, setTab] = useState('allocate');
  const [ulpin, setUlpin] = useState('SYNTHETIC0001A');
  const [building, setBuilding] = useState('B0001');
  const [cls, setCls] = useState('U');
  const [boundary, setBoundary] = useState('INNER_FACE');
  const [box, setBox] = useState(START_BOX);
  const [rid, setRid] = useState('');
  const readOnly = useReadOnly();

  const allocate = useRequest(allocateULPIN);
  const verify = useRequest(verifyCandidateGeometry);
  const lineage = useRequest(getLineage);
  const checks = useRequest(validateObject);
  const survey = useRequest(addSurvey);
  const allocated = allocate.data?.rid;
  const target = rid || allocated || '';

  const submitAllocate = (e) => {
    e.preventDefault();
    allocate.run({ parent_ulpin: ulpin, building_seq: building, cls, boundary_convention: boundary,
      data_provenance: 'SYNTHETIC', geometry: boxSolid(box) });
  };
  const submitVerify = (e) => {
    e.preventDefault();
    verify.run(target, boxSolid(box));
  };

  const tabs = [['flats', 'Find flats'], ['allocate', 'Register'], ['verify', 'Verify'], ['checks', 'Check T0–T4'], ['survey', 'Add a survey'], ['lineage', 'History']];

  return (
    <div className="modal-backdrop anim-fade-in" onClick={onClose}>
      <div className="modal-container glass anim-scale-up" onClick={e => e.stopPropagation()} style={{ maxWidth: '820px', width: '92vw' }}>
        <div className="modal-header">
          <div>
            <span className="badge badge-primary">REST API SANDBOX</span>
            <h2 style={{ margin: '6px 0 0 0', fontSize: '18px' }}>Try the registry API</h2>
          </div>
          <button className="btn-icon" onClick={onClose} title="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid var(--border)', paddingBottom: '8px', marginTop: '12px' }}>
          {tabs.map(([key, name]) => (
            <button key={key} className={`btn ${tab === key ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab(key)} style={{ fontSize: '12px' }}>
              {name}
            </button>
          ))}
        </div>

        <div style={{ marginTop: '16px', maxHeight: '440px', overflowY: 'auto' }}>
          <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '0 0 12px' }}>
            Every answer comes from the registry server. {readOnly ? READ_ONLY_NOTE : 'IDs created here are test records, not official ULPINs.'}
          </p>

          {tab === 'flats' && <FlatFinder ulpin={ulpin} building={building} />}

          {tab === 'allocate' && (
            <>
              <form onSubmit={submitAllocate} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <Field name="Parent ULPIN (14 characters)" value={ulpin} onChange={setUlpin} minLength={14} maxLength={14} />
                <Field name="Building sequence" value={building} onChange={setBuilding} />
                <div>
                  <label style={label}>Object class</label>
                  <select className="input-search" style={input} value={cls} onChange={e => setCls(e.target.value)}>
                    {Object.values(OBJECT_CLASSES).map(c => <option key={c.code} value={c.code}>{c.code}: {c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label style={label}>Boundary runs along</label>
                  <select className="input-search" style={input} value={boundary} onChange={e => setBoundary(e.target.value)}>
                    <option value="INNER_FACE">Inner wall face (RERA carpet area)</option>
                    <option value="WALL_CENTRE">Wall centre</option>
                    <option value="OUTER_FACE">Outer wall face</option>
                  </select>
                </div>
                <BoxFields box={box} onChange={setBox} />
                <button type="submit" className="btn btn-primary" disabled={allocate.loading} style={{ gridColumn: 'span 2', fontSize: '12px' }}>
                  {allocate.loading ? 'Allocating…' : 'Allocate an ID'}
                </button>
              </form>
              <Failure error={allocate.error} />
              {allocate.data && (
                <div className="card anim-fade-in" style={{ marginTop: '16px', fontSize: '12px' }}>
                  <span className="badge badge-valid">201 CREATED</span>
                  <Row name="ID">{allocate.data.rid}</Row>
                  <Row name="Public ID, which gives nothing away">{allocate.data.public_id}</Row>
                  <Row name="Natural key">{allocate.data.nk_digest}</Row>
                  <Row name="Locator">{allocate.data.nk_locator}</Row>
                  <Row name="Record hash">{allocate.data.binding_record_hash}</Row>
                  <Row name="Compared with existing objects">{allocate.data.ict_result}</Row>
                </div>
              )}
            </>
          )}

          {tab === 'verify' && (
            <>
              <form onSubmit={submitVerify} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div style={{ gridColumn: 'span 2' }}>
                  <Field name="Registered ID" value={target} onChange={setRid} placeholder="Allocate an ID first, or paste one" />
                </div>
                <BoxFields box={box} onChange={setBox} />
                <button type="submit" className="btn btn-primary" disabled={verify.loading} style={{ gridColumn: 'span 2', fontSize: '12px' }}>
                  {verify.loading ? 'Comparing…' : 'Compare this box with the registered shape'}
                </button>
              </form>
              <Failure error={verify.error} />
              {verify.data && (
                <div className="card anim-fade-in" style={{ marginTop: '16px', fontSize: '12px' }}>
                  <span className={`badge badge-${verify.data.result === 'MATCH' ? 'valid' : 'review'}`}>{verify.data.result}</span>
                  <div style={{ marginTop: '6px' }}>{verify.data.reason}</div>
                  {verify.data.iou3d != null && <Row name="Shared volume (3D IoU)">{(verify.data.iou3d * 100).toFixed(1)}%</Row>}
                  {verify.data.key_margin_m != null && (
                    <Row name="Each corner may move, without changing the key, by up to">{(verify.data.key_margin_m * 100).toFixed(1)} cm</Row>
                  )}
                  <Row name="Key of this box">{verify.data.computed_digest}</Row>
                  <Row name="Registered key">{verify.data.registered_digest}</Row>
                </div>
              )}
            </>
          )}

          {tab === 'checks' && (
            <>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'end' }}>
                <div style={{ flex: 1 }}>
                  <Field name="Registered ID" value={target} onChange={setRid} placeholder="Register an object first, or paste an ID" />
                </div>
                <button className="btn btn-primary" onClick={() => checks.run(target)} disabled={checks.loading || !target} style={{ fontSize: '12px' }}>
                  {checks.loading ? 'Checking…' : 'Run all checks'}
                </button>
              </div>
              <Failure error={checks.error} />
              {checks.data?.tier_results.map(t => <Tier key={t.tier} tier={t} />)}
            </>
          )}

          {tab === 'survey' && (
            <>
              <p style={{ fontSize: '12px', margin: 0 }}>
                Enter what a survey measured. The same difference can pass, fail or stay open, depending on how exact the survey is.
              </p>
              <Field name="Registered ID" value={target} onChange={setRid} placeholder="Register an object first, or paste an ID" />
              <SurveyForm rid={target} onSubmit={survey.run} loading={survey.loading} box={box} onBox={setBox} BoxFields={BoxFields} />
              <Failure error={survey.error} />
              {survey.data && <Tier tier={survey.data.tier_result} open />}
            </>
          )}

          {tab === 'lineage' && (
            <>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'end' }}>
                <div style={{ flex: 1 }}>
                  <Field name="Registered ID" value={target} onChange={setRid} placeholder="Allocate an ID first, or paste one" />
                </div>
                <button className="btn btn-primary" onClick={() => lineage.run(target)} disabled={lineage.loading || !target} style={{ fontSize: '12px' }}>
                  {lineage.loading ? 'Loading…' : 'Show history'}
                </button>
              </div>
              <Failure error={lineage.error} />
              {lineage.data && (
                <p style={{ fontSize: '12px' }}>
                  {lineage.data.chain_valid ? 'Every version still matches its hash.' : 'A stored version was changed after it was written.'}
                </p>
              )}
              {lineage.data?.versions?.map(v => (
                <div key={v.version} className="card" style={{ marginTop: '10px', fontSize: '11px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="badge badge-primary">Version {v.version}</span>
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>{v.timestamp}</span>
                  </div>
                  <Row name="Natural key">{v.nk_digest}</Row>
                  <Row name="Record hash">{v.record_hash}</Row>
                  <Row name="Previous hash">{v.prev_hash}</Row>
                  <Row name="Signed by">{v.sign_off?.examiner_id || 'not signed'}</Row>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
