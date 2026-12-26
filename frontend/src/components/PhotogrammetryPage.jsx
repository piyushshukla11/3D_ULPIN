import { useCallback, useEffect, useState } from 'react';
import NewSurvey from '../photogrammetry/NewSurvey.jsx';
import JobsView from '../photogrammetry/JobsView.jsx';
import ToolsView from '../photogrammetry/ToolsView.jsx';
import { getHardware } from '../photogrammetry/api.js';
import { READ_ONLY_NOTE, useReadOnly } from '../utils/useReadOnly.js';
import '../photogrammetry/studio.css';

const TABS = [
  { id: 'new', label: 'New survey' },
  { id: 'jobs', label: 'Jobs & results' },
  { id: 'tools', label: 'Tools' },
];

function WorkerStatus({ offline }) {
  const [hw, setHw] = useState(null);
  useEffect(() => {
    let live = true;
    const load = () => getHardware(100).then(d => live && setHw(d)).catch(() => live && setHw(false));
    load();
    const t = setInterval(load, 30000);
    return () => { live = false; clearInterval(t); };
  }, [offline]);

  if (offline || hw === false) {
    return <span className="ps-chip ps-chip-bad" title={offline || ''}>Backend offline</span>;
  }
  if (!hw) return <span className="ps-chip ps-chip-muted">Checking worker…</span>;
  if (!hw.worker_online) {
    return <span className="ps-chip ps-chip-warn" title={hw.worker_error}>ODM worker offline</span>;
  }
  const w = hw.worker;
  return (
    <span className="ps-chip ps-chip-ok" title={`OpenDroneMap ${w.engine_version}`}>
      ODM worker · {w.cpu_cores} cores · {w.total_memory_gb} GB{w.queue ? ` · ${w.queue} queued` : ''}
    </span>
  );
}

export default function PhotogrammetryPage({ onBack, onFlyToBuilding }) {
  const [tab, setTab] = useState('new');
  const [jobId, setJobId] = useState(null);
  const [offline, setOffline] = useState(null);
  const readOnly = useReadOnly();
  const reportOffline = useCallback((msg) => setOffline(msg || null), []);

  return (
    <div className="ps-page">
      <header className="ps-header">
        <div className="ps-row">
          <button type="button" className="ps-btn" onClick={onBack} title="Back to the 3D globe">← Globe</button>
          <h1>Drone Photogrammetry</h1>
        </div>
        <nav className="ps-tabs" role="tablist">
          {TABS.map(t => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id}
                    className={tab === t.id ? 'is-active' : ''} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        {readOnly && <span className="ps-chip ps-chip-warn" title={READ_ONLY_NOTE}>Read-only server</span>}
        <WorkerStatus offline={offline} />
      </header>

      <main className="ps-main">
        {tab === 'new' && (
          <NewSurvey onOffline={reportOffline}
                     onCreated={(job) => { setJobId(job.id); setTab('jobs'); }} />
        )}
        {tab === 'jobs' && (
          <JobsView selectedId={jobId} onSelect={setJobId} onOffline={reportOffline}
                    onFlyToBuilding={onFlyToBuilding} />
        )}
        {tab === 'tools' && <ToolsView />}
      </main>
    </div>
  );
}
