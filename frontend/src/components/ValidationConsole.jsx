import { useEffect, useState } from 'react';
import { tiersFromReport, unreachableTiers } from '../utils/validationTiers.js';

const BACKEND_BASE_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';
const EXAMINER_KEY = 'tesseract.examinerName';

export default function ValidationConsole({ building, onClose, _onSelectExplain }) {
  const [activeTier, setActiveTier] = useState('T2');
  const [selectedFinding, setSelectedFinding] = useState(null);
  const [overrideNote, setOverrideNote] = useState('');
  const [examiner, setExaminer] = useState(() => {
    try { return localStorage.getItem(EXAMINER_KEY) || ''; } catch { return ''; }
  });
  const [actionHistory, setActionHistory] = useState([]);
  const [actionError, setActionError] = useState('');
  // Validation results keyed by building, so a stale run is never shown.
  const [run, setRun] = useState({ id: null, tiers: null, error: '' });
  const buildingId = building?.building_id;

  useEffect(() => {
    if (!buildingId || building?.tier_results) return undefined;
    let live = true;
    fetch(`${BACKEND_BASE_URL}/api/validation/run?building_id=${encodeURIComponent(buildingId)}`, { method: 'POST' })
      .then(async r => {
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail || `HTTP ${r.status}`);
        return r.json();
      })
      .then(report => live && setRun({ id: buildingId, tiers: tiersFromReport(buildingId, report), error: '' }))
      .catch(err => live && setRun({ id: buildingId, error: err.message,
                                     tiers: unreachableTiers(buildingId, `Validation did not run: ${err.message}`) }));
    fetch(`${BACKEND_BASE_URL}/api/examiner/actions?building_id=${encodeURIComponent(buildingId)}`)
      .then(r => (r.ok ? r.json() : []))
      .then(list => live && setActionHistory(list))
      .catch(() => {});
    return () => { live = false; };
  }, [buildingId, building?.tier_results]);

  if (!building) return null;

  const tiers = building.tier_results || (run.id === buildingId ? run.tiers : null);
  const loading = !tiers;

  const evidence = building.evidence_sufficiency || {
    available: [building.source || 'Source not recorded'],
    required_for_full_pass: [],
    unverifiable_checks: ['Plan-vs-as-built reconciliation (no linked plan)', 'Rights consistency (no linked RRR records)'],
  };

  const explainObjects = building.explain_objects || [];

  const handleAction = async (action) => {
    setActionError('');
    if (examiner.trim().length < 2) {
      setActionError('Enter your name as the examiner first.');
      return;
    }
    if (action === 'OVERRIDE' && overrideNote.trim().length < 10) {
      setActionError('A statutory override needs a justification of at least 10 characters.');
      return;
    }
    try {
      localStorage.setItem(EXAMINER_KEY, examiner.trim());
    } catch { /* private mode */ }
    try {
      const r = await fetch(`${BACKEND_BASE_URL}/api/examiner/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ building_id: buildingId, action, examiner: examiner.trim(), note: overrideNote.trim(),
                               finding_id: selectedFinding?.finding_id, tier: activeTier }),
      });
      const body = await r.json().catch(() => null);
      if (!r.ok) throw new Error(body?.detail || `HTTP ${r.status}`);
      setActionHistory(prev => [body, ...prev]);
      setOverrideNote('');
    } catch (err) {
      setActionError(`Not recorded: ${err.message}`);
    }
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'PASS':
        return <span className="badge badge-valid">PASS</span>;
      case 'WARN':
        return <span className="badge badge-review">WARN</span>;
      case 'FAIL':
        return <span className="badge badge-invalid">FAIL</span>;
      case 'UNVERIFIABLE':
      default:
        return <span className="badge badge-draft" style={{ background: '#737373' }}>UNVERIFIABLE</span>;
    }
  };

  return (
    <div className="modal-backdrop anim-fade-in" onClick={onClose}>
      <div className="modal-container glass anim-scale-up" onClick={e => e.stopPropagation()} style={{ maxWidth: '860px', width: '92vw' }}>
        <div className="modal-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span className="badge badge-primary">PHASE 7 & 11 CONFORMANCE</span>
              <span className="mono" style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{building.canonical_rid || building.building_id}</span>
            </div>
            <h2 style={{ margin: '6px 0 0 0', fontSize: '18px' }}>Multi-Tier Cadastral Validation Console (T0–T5)</h2>
          </div>
          <button className="btn-icon" onClick={onClose} title="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        {/* Evidence Sufficiency Banner — Zero Silent PASS Upgrades doctrine */}
        <div className="card" style={{ margin: '14px 0', borderLeft: '3px solid #f59e0b', background: '#0b0b0b' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: '12px', color: '#f59e0b', textTransform: 'uppercase' }}>
                Evidence Sufficiency Ladder (Section 4.2)
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '3px' }}>
                Zero Silent PASS Upgrades: Absent terrestrial or interior evidence strictly produces <strong>UNVERIFIABLE</strong>.
              </div>
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              {evidence.available?.map(e => (
                <span key={e} className="badge badge-valid" style={{ fontSize: '10px' }}>{e}</span>
              ))}
            </div>
          </div>
          {evidence.unverifiable_checks?.length > 0 && (
            <div style={{ marginTop: '8px', padding: '6px 10px', background: 'rgba(0,0,0,0.5)', borderRadius: '4px', fontSize: '11px', color: '#fcd34d', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
                <line x1="12" y1="9" x2="12" y2="13"/>
                <line x1="12" y1="17" x2="12.01" y2="17"/>
              </svg>
              <span><strong>Unverifiable Checks:</strong> {evidence.unverifiable_checks.join(', ')}</span>
            </div>
          )}
        </div>

        {/* Tier Selector Tabs */}
        <div style={{ display: 'flex', gap: '6px', borderBottom: '1px solid var(--border)', paddingBottom: '8px', overflowX: 'auto' }}>
          {loading && <span style={{ fontSize: '12px', color: 'var(--text-secondary)', padding: '6px' }}>Running validation…</span>}
          {(tiers || []).map(t => (
            <button
              key={t.tier}
              className={`btn ${activeTier === t.tier ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => { setActiveTier(t.tier); setSelectedFinding(null); }}
              style={{ fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 12px' }}
            >
              <span>{t.tier}</span>
              <span style={{ fontWeight: 400, opacity: 0.8 }}>{t.name.split(' ')[0]}</span>
              {getStatusBadge(t.status)}
            </button>
          ))}
        </div>

        {/* Tier Content Details */}
        <div style={{ marginTop: '16px', maxHeight: '420px', overflowY: 'auto' }}>
          {(() => {
            const curTier = (tiers || []).find(t => t.tier === activeTier);
            if (!curTier) return null;

            return (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                  <h3 style={{ fontSize: '14px', margin: 0 }}>
                    {curTier.tier} — {curTier.name}
                  </h3>
                  {getStatusBadge(curTier.status)}
                </div>

                {curTier.passed?.length > 0 && (
                  <div style={{ marginBottom: '10px', fontSize: '12px', color: 'var(--text-secondary)' }}>
                    {curTier.passed.map(c => (
                      <div key={c.id} style={{ padding: '3px 0' }}>
                        <span style={{ color: '#10b981', fontWeight: 600, marginRight: '6px' }}>PASS</span>
                        {c.name}: {c.detail}
                      </div>
                    ))}
                  </div>
                )}
                {curTier.findings?.length === 0 ? (
                  <div style={{ padding: '16px', textAlign: 'center', color: 'var(--text-secondary)', background: 'rgba(255,255,255,0.02)', borderRadius: '8px', fontSize: '12px' }}>
                    No open findings in this tier.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {curTier.findings.map(f => (
                      <div
                        key={f.finding_id}
                        className="card"
                        style={{
                          borderLeft: f.severity === 'FAIL' ? '3px solid var(--red)' : '3px solid var(--amber)',
                          background: 'rgba(255,255,255,0.03)',
                          cursor: 'pointer'
                        }}
                        onClick={() => {
                          // Only what the finding actually contains; nothing invented.
                          const exp = explainObjects.find(e => e.finding_id === f.finding_id) || {
                            finding_id: f.finding_id,
                            finding_type: f.finding_type,
                            severity: f.severity,
                            rule: { rule_id: f.rule_id, description: f.message },
                          };
                          setSelectedFinding(exp);
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                          <div>
                            <span className="mono" style={{ fontSize: '10px', color: 'var(--accent)' }}>{f.finding_id}</span>
                            <div style={{ fontWeight: 600, fontSize: '13px', marginTop: '2px' }}>{f.finding_type}</div>
                            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>{f.message}</div>
                          </div>
                          {getStatusBadge(f.severity)}
                        </div>
                        <div style={{ marginTop: '8px', fontSize: '11px', color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="11" cy="11" r="8"/>
                            <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                          </svg>
                          <span>View Explain Object & Examiner Actions →</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Selected Explain Object Inspector */}
          {selectedFinding && (
            <div className="card anim-fade-in" style={{ marginTop: '16px', background: '#0b0b0b', border: '1px solid var(--accent)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <span className="badge badge-primary">EXPLAIN OBJECT (Section 7.5)</span>
                  <h4 style={{ margin: '6px 0 0 0', fontSize: '14px' }}>{selectedFinding.finding_type} ({selectedFinding.finding_id})</h4>
                </div>
                <button className="btn-icon" style={{ padding: '2px 6px' }} onClick={() => setSelectedFinding(null)} title="Close Inspector">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18"/>
                    <line x1="6" y1="6" x2="18" y2="18"/>
                  </svg>
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginTop: '12px', fontSize: '12px' }}>
                <div>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '11px' }}>Rule Violated</div>
                  <div className="mono" style={{ fontWeight: 600 }}>{selectedFinding.rule?.rule_id}</div>
                  <div style={{ fontSize: '11px', marginTop: '2px' }}>{selectedFinding.rule?.description}</div>
                  {selectedFinding.rule?.policy_reference && (
                    <div style={{ marginTop: '4px', color: '#e5e5e5', fontSize: '11px' }}>
                      <strong>Policy Ref:</strong> {selectedFinding.rule.policy_reference}
                    </div>
                  )}
                </div>

                <div>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '11px' }}>Evidence & Confidence</div>
                  <div><strong>Evidence Class:</strong> {selectedFinding.evidence?.evidence_class ?? 'not recorded'}</div>
                  <div><strong>Sigma Measurement:</strong> {selectedFinding.evidence?.sigma_measurement != null ? `${selectedFinding.evidence.sigma_measurement} m` : 'not recorded'}</div>
                  <div><strong>Confidence:</strong> {selectedFinding.confidence != null ? `${(selectedFinding.confidence * 100).toFixed(1)}%` : 'not recorded'}</div>
                  {selectedFinding.geometry_overlay?.magnitude && (
                    <div><strong>Discrepancy Magnitude:</strong> <span style={{ color: '#ef4444', fontWeight: 600 }}>{selectedFinding.geometry_overlay.magnitude}</span></div>
                  )}
                </div>
              </div>

              {/* Examiner Review Actions (T5) */}
              <div style={{ marginTop: '16px', paddingTop: '12px', borderTop: '1px solid var(--border)' }}>
                <div style={{ fontWeight: 600, fontSize: '12px', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span>T5 Examiner Action Console:</span>
                  {actionHistory[0] && <span className="badge badge-valid">LAST: {actionHistory[0].action.replace('EXAMINER_', '')}</span>}
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button className="btn btn-ghost" style={{ fontSize: '11px', color: '#10b981', display: 'flex', alignItems: 'center', gap: '5px' }} onClick={() => handleAction('ACCEPT')}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12"/>
                    </svg>
                    <span>Accept Finding</span>
                  </button>
                  <button className="btn btn-ghost" style={{ fontSize: '11px', color: '#ef4444', display: 'flex', alignItems: 'center', gap: '5px' }} onClick={() => handleAction('REJECT')}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="18" y1="6" x2="6" y2="18"/>
                      <line x1="6" y1="6" x2="18" y2="18"/>
                    </svg>
                    <span>Reject Finding</span>
                  </button>
                  <button className="btn btn-primary" style={{ fontSize: '11px', display: 'flex', alignItems: 'center', gap: '5px' }} onClick={() => handleAction('OVERRIDE')}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 3v18M6 8l6-5 6 5M6 8v4a6 6 0 0 0 12 0V8"/>
                      <path d="M4 14h4M16 14h4"/>
                    </svg>
                    <span>Statutory Override</span>
                  </button>
                </div>

                <div style={{ marginTop: '8px', display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    placeholder="Examiner name"
                    aria-label="Examiner name"
                    className="input-search"
                    style={{ width: '180px', fontSize: '11px', padding: '6px 10px' }}
                    value={examiner}
                    onChange={e => setExaminer(e.target.value)}
                  />
                  <input
                    type="text"
                    placeholder="Note (required for a statutory override)..."
                    className="input-search"
                    style={{ width: '100%', fontSize: '11px', padding: '6px 10px' }}
                    value={overrideNote}
                    onChange={e => setOverrideNote(e.target.value)}
                  />
                </div>

                {actionError && <div style={{ marginTop: '8px', fontSize: '11px', color: '#fca5a5' }}>{actionError}</div>}
                {actionHistory.length > 0 && (
                  <div style={{ marginTop: '10px', fontSize: '11px' }}>
                    <div style={{ color: 'var(--text-secondary)' }}>Audit trail (hash-chained, server-side):</div>
                    {actionHistory.map(h => (
                      <div key={h.log_id} className="mono" style={{ fontSize: '10px', color: 'var(--accent)', marginTop: '2px' }}
                           title={`hash ${h.this_hash}`}>
                        [{h.created_at.slice(0, 19).replace('T', ' ')}] {h.actor}: {h.action.replace('EXAMINER_', '')}
                        {h.payload?.tier ? ` (${h.payload.tier})` : ''}{h.payload?.note ? ` — ${h.payload.note}` : ''}
                        {' '}#{h.this_hash.slice(0, 10)}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ marginTop: '16px', display: 'flex', justifyContent: 'flex-end' }}>
          <button className="btn" onClick={onClose}>Close Console</button>
        </div>
      </div>
    </div>
  );
}
