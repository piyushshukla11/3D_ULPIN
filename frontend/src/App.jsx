import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import WorkbenchCockpit    from './components/WorkbenchCockpit.jsx';
import LayerPanel          from './components/LayerPanel.jsx';
// CesiumViewer lazy-loaded: defers the ~12MB Cesium bundle until first render
// Cuts initial page load time by 70-80% — Landing Page appears instantly.
const CesiumViewer = lazy(() => import('./components/CesiumViewer.jsx'));
import DetailPanel         from './components/DetailPanel.jsx';
const InteriorWalkthrough = lazy(() => import('./components/InteriorWalkthrough.jsx'));
import { buildFullFloorList } from './utils/floorLayouts.js';
import LandingPage         from './components/LandingPage.jsx';
const ValidationConsole = lazy(() => import('./components/ValidationConsole.jsx'));
const ConflictWorkflowModal = lazy(() => import('./components/ConflictWorkflowModal.jsx'));
const VerticalStrataExplorer = lazy(() => import('./components/VerticalStrataExplorer.jsx'));
const OpenAPISandboxModal = lazy(() => import('./components/OpenAPISandboxModal.jsx'));
const CadastreExportModal = lazy(() => import('./components/CadastreExportModal.jsx'));
const PhotogrammetryPage = lazy(() => import('./components/PhotogrammetryPage.jsx'));
import { QUALITY_PRESETS, detectQuality, resolveQuality, saveQualityChoice } from './utils/graphicsQuality.js';
import { getJobOverlays, listJobs, surveyLayerFor } from './photogrammetry/api.js';
import { getBuildings, getParcels, getAllPilotDataAsync, ALL_FALLBACK_PARCELS } from './mock/api.js';

// Without a Cesium ion token the globe falls back to keyless imagery and flat
// terrain (see CesiumViewer); tell the user what they are missing, once per session.
const ION_ENABLED = Boolean(import.meta.env.VITE_CESIUM_ION_TOKEN);

function IonNotice() {
  const [hidden, setHidden] = useState(() => {
    try { return sessionStorage.getItem('tesseract.ionNotice') === 'hidden'; } catch { return false; }
  });
  if (ION_ENABLED || hidden) return null;
  return (
    <div role="status" style={{
      position: 'fixed', right: 24, bottom: 76, zIndex: 95, maxWidth: 340, padding: '10px 12px',
      borderRadius: 10, background: 'rgba(12, 12, 12, 0.95)', border: '1px solid #404040',
      color: '#d4d4d4', fontSize: 12, lineHeight: 1.45, boxShadow: '0 8px 24px rgba(0,0,0,.5)',
    }}>
      <strong style={{ color: '#fafafa' }}>No Cesium ion token</strong>: flat terrain and ArcGIS imagery;
      3D buildings and the Google mesh are off. Set <code>VITE_CESIUM_ION_TOKEN</code> in
      {' '}<code>frontend/.env.local</code> to enable them.
      <button type="button" onClick={() => {
        try { sessionStorage.setItem('tesseract.ionNotice', 'hidden'); } catch { /* private mode */ }
        setHidden(true);
      }} style={{ marginLeft: 8, background: 'none', border: 0, color: '#e5e5e5', cursor: 'pointer', font: 'inherit' }}>
        Dismiss
      </button>
    </div>
  );
}

// Graphics quality decides which heavy layers start on (Google 3D mesh, OSM buildings).
const INITIAL_QUALITY = resolveQuality();

const DEFAULT_LAYERS = {
  google3d:    QUALITY_PRESETS[INITIAL_QUALITY.id].google3d,
  tileset3d:   QUALITY_PRESETS[INITIAL_QUALITY.id].osmDefault,
  shadows:     false,
  parcels:     true,
  buildings:   true,
  interior:    true,
  volumes:     true,
  underground: true,
  surveys:     true,
};

// City intro info shown on city change
const CITY_INFO = {
  bengaluru: {
    label: 'Bengaluru', country: 'India',
    desc: 'Primary engineering pilot — mixed-use high-rise urban context',
    color: '#ffffff',
  },
  mumbai: {
    label: 'Mumbai', country: 'India',
    desc: 'Indian validation — vertical density & complex parcel relationships',
    color: '#e5e5e5',
  },
  netherlands: {
    label: 'Rotterdam', country: 'Netherlands',
    desc: 'Geospatial benchmark — BAG/AHN4 LiDAR, mixed-use cityscape',
    color: '#d4d4d4',
  },
  singapore: {
    label: 'Singapore', country: 'Singapore',
    desc: 'International strata benchmark — 3D space parcels, volumetric titles',
    color: '#c2c2c2',
  },
};

export default function App() {
  const [allBuildings, setAllBuildings]   = useState([]);
  const [allParcels, setAllParcels]       = useState(ALL_FALLBACK_PARCELS || []);

  useEffect(() => {
    getAllPilotDataAsync().then(({ allBuildings: ab, allParcels: ap }) => {
      setAllBuildings(ab);
      setAllParcels(ap);
    }).catch(() => {});
  }, []);

  const [city, setCity]                   = useState(null); // Starts on full Earth space orbit view
  const [flyTimestamp, setFlyTimestamp]   = useState(0);
  const [buildings, setBuildings]         = useState([]);
  const [parcels, setParcels]             = useState([]);
  const [loading, setLoading]             = useState(false);
  const [selectedBuilding, setSelected]   = useState(null);
  const [layers, setLayers]               = useState(DEFAULT_LAYERS);
  const [quality, setQuality]             = useState(INITIAL_QUALITY);
  // Drone surveys shown on the globe (orthophoto drape + 3D mesh), one per job.
  const [surveyLayers, setSurveyLayers]   = useState([]);
  const addSurveyLayer = useCallback((survey) => {
    if (!survey) return;
    setSurveyLayers(prev => [survey, ...prev.filter(s => s.jobId !== survey.jobId)]);
  }, []);

  // Published surveys come back after a reload (the backend keeps them).
  useEffect(() => {
    let live = true;
    listJobs().then(async (jobs) => {
      const published = jobs.filter(j => j.published && j.status === 'COMPLETED');
      const layers = await Promise.all(published.map(j =>
        getJobOverlays(j.id).then(o => surveyLayerFor(j, o)).catch(() => null)));
      if (live) setSurveyLayers(layers.filter(Boolean));
    }).catch(() => { /* backend offline: nothing to restore */ });
    return () => { live = false; };
  }, []);

  // User picked a graphics preset (or Auto): remember it, apply it live, and
  // switch the heavy layers to that preset's defaults.
  const handleQualityChange = useCallback((choice) => {
    saveQualityChoice(choice);
    const detected = detectQuality();
    const id = choice === 'auto' ? detected.id : choice;
    setQuality({ id, choice, source: choice === 'auto' ? 'auto' : 'saved', detected });
    setLayers(prev => ({ ...prev, google3d: QUALITY_PRESETS[id].google3d,
                         tileset3d: QUALITY_PRESETS[id].osmDefault }));
  }, []);
  const [explodedFloor, setExplodedFloor] = useState(null);
  const [showPhotogrammetryPage, setShowPhotogrammetryPage] = useState(false);
  const [cityBanner, setCityBanner]       = useState(null);
  const [showLanding, setShowLanding]     = useState(true);
  const [landingExiting, setLandingExiting] = useState(false);

  // Prefetch CesiumViewer chunk while landing page is visible without creating a WebGL context
  useEffect(() => {
    const id = typeof requestIdleCallback !== 'undefined'
      ? requestIdleCallback(() => import('./components/CesiumViewer.jsx'))
      : setTimeout(() => import('./components/CesiumViewer.jsx'), 1500);
    return () => (typeof cancelIdleCallback !== 'undefined' ? cancelIdleCallback(id) : clearTimeout(id));
  }, []);
  // Interior walkthrough state
  const [interiorActive, setInteriorActive] = useState(false);
  const [currentFloorIdx, setCurrentFloorIdx] = useState(0);
  const [layerPanelOpen, setLayerPanelOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeMode, setActiveMode] = useState('globe');
  // 3D ULPIN Registry & Dispute Modals
  const [showValidation, setShowValidation] = useState(false);
  const [showConflicts, setShowConflicts]   = useState(false);
  const [showStrata, setShowStrata]         = useState(false);
  const [showSandbox, setShowSandbox]       = useState(false);
  const [showExport, setShowExport]         = useState(false);
  const cameraControlsRef = useRef(null);
  const flyToFloorFnRef = useRef(null);
  const bannerTimer = useRef(null);

  // Sync --panel-w CSS variable so overlays align automatically
  useEffect(() => {
    if (!city || sidebarCollapsed) {
      document.documentElement.style.setProperty('--panel-w', '0px');
    } else {
      document.documentElement.style.setProperty('--panel-w', '380px');
    }
  }, [city, sidebarCollapsed]);

  const handleCameraControlsReady = useCallback((controls) => {
    cameraControlsRef.current = controls;
  }, []);

  // Dedicated city selector callback ensuring camera flight
  const handleCitySelect = useCallback((nextCity) => {
    setCity(nextCity);
    setSidebarCollapsed(false);
    setFlyTimestamp(Date.now());
  }, []);

  const handleReturnToEarth = useCallback(() => {
    setCity(null);
    setSelected(null);
    setFlyTimestamp(Date.now());
  }, []);

  // Real-world conflict scenario launcher
  const handleTriggerConflict = useCallback((scenario) => {
    if (scenario.city && scenario.city !== city) {
      handleCitySelect(scenario.city, 'globe');
    }
    const targetBld = allBuildings.find(b => b.building_id === scenario.building_id) || null;
    if (targetBld) {
      setSelected(targetBld);
    }
    if (scenario.coords) {
      cameraControlsRef.current?.flyToCoords(scenario.coords);
    }
    setShowConflicts(false);
    setTimeout(() => {
      setShowValidation(true);
    }, 2200);
  }, [city, allBuildings, handleCitySelect]);

  const handleEnterApp = useCallback((targetCity) => {
    if (targetCity && typeof targetCity === 'string') {
      handleCitySelect(targetCity);
    } else {
      // Do NOT fly to any city unless explicitly selected — stay in Earth space orbit
      setCity(null);
    }
    // Animate landing page out first, then unmount after transition completes
    setLandingExiting(true);
    setTimeout(() => {
      setShowLanding(false);
      setLandingExiting(false);
    }, 520);
  }, [handleCitySelect]);

  // Jump from a photogrammetry result to the 3D globe. `siblings` are the other
  // buildings of the same survey, so the whole survey appears, not just one.
  const handleFlyToBuilding = useCallback((bld, siblings = [], survey = null) => {
    if (!bld) return;
    addSurveyLayer(survey);
    const targetCity = bld.city || 'bengaluru';
    if (city !== targetCity) {
      setCity(targetCity);
      setFlyTimestamp(Date.now());
    }
    const added = [bld, ...siblings.filter(s => s.building_id !== bld.building_id)];
    const addedIds = new Set(added.map(b => b.building_id));
    setBuildings(prev => [...added, ...prev.filter(b => !addedIds.has(b.building_id))]);
    setAllBuildings(prev => [...added, ...prev.filter(b => !addedIds.has(b.building_id))]);
    setSelected(bld);
    setShowLanding(false);
    setShowPhotogrammetryPage(false);
    setSidebarCollapsed(false);
  }, [city, addSurveyLayer]);

  // Reset selection & synchronize cached data when switching to a different city during render
  const [prevCity, setPrevCity] = useState(city);
  if (city !== prevCity) {
    setPrevCity(city);
    if (selectedBuilding && selectedBuilding.city !== city) {
      setSelected(null);
    }
    setExplodedFloor(null);
    if (!city) {
      setBuildings([]);
      setParcels([]);
      setCityBanner(null);
      setLoading(false);
    } else {
      const localB = allBuildings.filter(b => b.city === city);
      const localP = allParcels.filter(p => p.city === city);
      setBuildings(localB);
      setParcels(localP);
      setLoading(!localB.length);
      setCityBanner(CITY_INFO[city]);
    }
  }

  // Load buildings & parcels asynchronously when city changes — dynamic loading fallback
  useEffect(() => {
    if (!city) return;

    // Clear city intro banner after timeout
    clearTimeout(bannerTimer.current);
    bannerTimer.current = setTimeout(() => setCityBanner(null), 3200);

    // Asynchronously ensure city buildings & parcels are loaded from dynamic chunks or backend
    Promise.all([getBuildings(city), getParcels(city)]).then(([bData, pData]) => {
      if (bData && bData.length) {
        setBuildings(prev => (prev.length === bData.length && prev[0]?.building_id === bData[0]?.building_id ? prev : bData));
        setAllBuildings(prev => {
          const hasCity = prev.some(b => b.city === city);
          if (hasCity && prev.filter(b => b.city === city).length === bData.length) return prev;
          const withoutCity = prev.filter(b => b.city !== city);
          return [...withoutCity, ...bData];
        });
      }
      if (pData && pData.length) {
        setParcels(prev => (prev.length === pData.length && prev[0]?.parcel_id === pData[0]?.parcel_id ? prev : pData));
      }
      setLoading(false);
    }).catch(() => {
      setLoading(false);
    });

    return () => clearTimeout(bannerTimer.current);
  }, [city, allBuildings, allParcels]);

  const handleBuildingClick = useCallback((buildingId, buildingObj, _floorIdx = 0) => {
    if (!buildingId) { setSelected(null); setExplodedFloor(null); setInteriorActive(false); return; }
    // buildingObj is provided for dynamic virtual buildings not in the buildings state array
    const b = buildingObj ?? buildings.find(b => b.building_id === buildingId) ?? allBuildings.find(b => b.building_id === buildingId);
    if (!b) return;
    setSelected(b);
    setExplodedFloor(null);
    // Interior mode is NOT auto-entered on building click.
    // User must explicitly press the "Walk Inside 3D" button to enter interior.
    setInteriorActive(false);
  }, [buildings, allBuildings]);

  const handleToggleLayer = useCallback((id) => {
    setLayers(prev => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleBuildingSelectFromSearch = useCallback((b) => {
    if (b && b.city && b.city !== city) {
      handleCitySelect(b.city);
    }
    setSelected(b);
    // Interior mode is NOT auto-entered on search selection.
    // User must explicitly press the "Walk Inside 3D" button.
    setInteriorActive(false);
    setCurrentFloorIdx(0);
  }, [city, handleCitySelect]);

  // Interior walkthrough handlers
  // `bld` is passed when the button also selects the building in the same
  // click, before selectedBuilding has updated. Buttons wired straight to this
  // handler pass a click event instead, which is ignored.
  const handleEnterInterior = useCallback((bld) => {
    const target = bld?.building_id ? bld : selectedBuilding;
    if (!target) return;
    if (target !== selectedBuilding) setSelected(target);
    setInteriorActive(true);
    setCurrentFloorIdx(0);
    // buildFullFloorList synthesizes ALL floors from floor_count, not just named key floors
    const floorList = buildFullFloorList(target);
    flyToFloorFnRef.current?.(target, 0, floorList);
  }, [selectedBuilding]);

  const handleExitInterior = useCallback(() => {
    setInteriorActive(false);
    setCurrentFloorIdx(0);
  }, []);

  const handleFloorChange = useCallback((idx) => {
    setCurrentFloorIdx(idx);
    if (!selectedBuilding) return;
    const floorList = buildFullFloorList(selectedBuilding);
    flyToFloorFnRef.current?.(selectedBuilding, idx, floorList);
  }, [selectedBuilding]);

  const handleFlyToFloorReady = useCallback((fn) => {
    flyToFloorFnRef.current = fn;
  }, []);

  return (
    <>
      {/* 1. Landing Page (Rendered directly over the live Cesium Globe) */}
      {(showLanding || landingExiting) && (
        <LandingPage
          onEnter={handleEnterApp}
          isExiting={landingExiting}
        />
      )}

      {/* 2. Inner App Cockpit (Shown once user enters the 3D Cadastre) */}
      {!showLanding && (
        <WorkbenchCockpit
          city={city}
          sidebarOpen={Boolean(city && !sidebarCollapsed)}
          onCityChange={handleCitySelect}
          onResetOrbit={handleReturnToEarth}
          onZoomIn={() => cameraControlsRef.current?.zoomIn()}
          onZoomOut={() => cameraControlsRef.current?.zoomOut()}
          onResetCamera={() => cameraControlsRef.current?.resetCamera()}
          onSlantView={() => cameraControlsRef.current?.slantView()}
          onTopView={() => cameraControlsRef.current?.topView()}
          onToggleLayerPanel={() => setLayerPanelOpen(prev => !prev)}
          layerPanelOpen={layerPanelOpen}
          onToggleLayer={handleToggleLayer}
          layers={layers}
          activeMode={activeMode}
          onModeChange={setActiveMode}
          onReturnToLanding={() => { handleReturnToEarth(); setShowLanding(true); }}
          onOpenDisputes={() => setShowConflicts(true)}
          onOpenStrata={() => setShowStrata(true)}
          onOpenSandbox={() => setShowSandbox(true)}
          onOpenExport={() => setShowExport(true)}
          onOpenPhotogrammetry={() => setShowPhotogrammetryPage(true)}
          quality={quality}
          onQualityChange={handleQualityChange}
          allBuildings={allBuildings}
          onSelectBuilding={handleBuildingSelectFromSearch}
        />
      )}

      {!showLanding && layerPanelOpen && (
        <LayerPanel
          layers={layers}
          onToggle={handleToggleLayer}
          buildings={buildings}
          currentCity={city}
          onCityChange={handleCitySelect}
          onResetOrbit={() => handleCitySelect(null)}
          onClose={() => setLayerPanelOpen(false)}
        />
      )}

      {/* 3. Full-Bleed 3D Cesium Engine (Earth Globe) */}
      <div style={{ width: '100%', height: '100%' }}>
        {(!showLanding || landingExiting) && (
          <Suspense fallback={<div style={{ width: '100%', height: '100%', background: '#0a0a0a' }} />}>
            <CesiumViewer
              city={city}
              flyTimestamp={flyTimestamp}
              buildings={buildings}
              parcels={parcels}
              allBuildings={allBuildings}
              allParcels={allParcels}
              layers={layers}
              selectedBuilding={selectedBuilding}
              onBuildingClick={handleBuildingClick}
              onCitySelect={handleCitySelect}
              explodedFloor={explodedFloor}
              onFlyToFloorReady={handleFlyToFloorReady}
              interiorMode={interiorActive}
              currentFloorIdx={currentFloorIdx}
              onCameraControlsReady={handleCameraControlsReady}
              quality={quality.id}
              paused={showPhotogrammetryPage}
              surveys={surveyLayers}
            />
          </Suspense>
        )}
      </div>

      {/* 4. City Cadastre Sidebar (Available only inside pilot cities) */}
      {!showLanding && city && (
        <DetailPanel
          city={city}
          buildings={buildings}
          building={selectedBuilding}
          onSelectBuilding={handleBuildingClick}
          explodedFloor={explodedFloor}
          onFloorClick={setExplodedFloor}
          onClose={() => { setSelected(null); setExplodedFloor(null); setInteriorActive(false); }}
          onEnterInterior={handleEnterInterior}
          isCollapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed(prev => !prev)}
          onOpenValidationConsole={() => setShowValidation(true)}
          onOpenStrata={() => setShowStrata(true)}
          onOpenExport={() => setShowExport(true)}
          onReturnToEarth={handleReturnToEarth}
          onCitySelect={handleCitySelect}
          allBuildings={allBuildings}
        />
      )}

      {/* 5. 3D ULPIN Registry & Dispute Workflows Modals */}
      {/* On-demand panels load their code when first opened */}
      <Suspense fallback={null}>
      {showValidation && (selectedBuilding || (buildings && buildings[0]) || (allBuildings && allBuildings[0])) && (
        <ValidationConsole
          building={selectedBuilding || buildings[0] || allBuildings[0]}
          onClose={() => setShowValidation(false)}
        />
      )}

      {showConflicts && (
        <ConflictWorkflowModal
          onClose={() => setShowConflicts(false)}
          onTriggerScenario={handleTriggerConflict}
        />
      )}

      {showStrata && (selectedBuilding || (buildings && buildings[0]) || (allBuildings && allBuildings[0])) && (
        <VerticalStrataExplorer
          building={selectedBuilding || buildings[0] || allBuildings[0]}
          onClose={() => setShowStrata(false)}
        />
      )}

      {showSandbox && (
        <OpenAPISandboxModal
          building={selectedBuilding || (buildings && buildings[0]) || (allBuildings && allBuildings[0])}
          onClose={() => setShowSandbox(false)}
        />
      )}

      {showExport && (selectedBuilding || (buildings && buildings[0]) || (allBuildings && allBuildings[0])) && (
        <CadastreExportModal
          building={selectedBuilding || buildings[0] || allBuildings[0]}
          onClose={() => setShowExport(false)}
        />
      )}

      {!showLanding && (
        <InteriorWalkthrough
          building={selectedBuilding}
          currentFloorIdx={currentFloorIdx}
          onFloorChange={handleFloorChange}
          onEnter={handleEnterInterior}
          onExit={handleExitInterior}
          isActive={interiorActive}
        />
      )}

      {/* Loading overlay */}
      </Suspense>

      {loading && (
        <div className="city-loading">
          <div className="city-loading-spinner" />
          <span>Loading city data…</span>
        </div>
      )}


      {/* City intro banner */}
      {cityBanner && (
        <div className="city-banner" style={{ '--banner-color': cityBanner.color }}>
          <div className="city-banner-name">{cityBanner.label}</div>
          <div className="city-banner-country">{cityBanner.country}</div>
          <div className="city-banner-desc">{cityBanner.desc}</div>
        </div>
      )}

      {!showLanding && <IonNotice />}

      <Suspense fallback={null}>
      {showPhotogrammetryPage && (
        <PhotogrammetryPage
          onBack={() => setShowPhotogrammetryPage(false)}
          onFlyToBuilding={handleFlyToBuilding}
        />
      )}
      </Suspense>

      <style>{`
        .photogrammetry-fab {
          background: rgba(229, 229, 229, 0.12);
          border-color: rgba(229, 229, 229, 0.4);
          color: #e5e5e5;
          padding: 8px 18px;
          font-size: 13px; font-weight: 500;
          border-radius: var(--r-pill);
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
          transition: all var(--t-normal);
          cursor: pointer;
          display: flex; align-items: center; gap: 8px;
        }
        .photogrammetry-fab:hover {
          background: rgba(229, 229, 229, 0.2);
          border-color: #e5e5e5;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
        }

        /* City loading indicator */
        .city-loading {
          position: fixed;
          top: calc(var(--topbar-h) + 16px);
          left: 50%; transform: translateX(-50%);
          z-index: 200;
          display: flex; align-items: center; gap: 10px;
          background: rgba(18,18,18,0.92);
          backdrop-filter: blur(12px);
          border: 1px solid var(--border-strong);
          border-radius: var(--r-pill);
          padding: 8px 18px;
          font-size: 13px; color: var(--cyan);
          box-shadow: var(--cyan-glow);
          animation: fadeInUp var(--t-fast) forwards;
        }
        .city-loading-spinner {
          width: 14px; height: 14px;
          border: 2px solid rgba(255,255,255,0.25);
          border-top-color: var(--cyan);
          border-radius: 50%;
          animation: spin 0.7s linear infinite;
          flex-shrink: 0;
        }
        @keyframes spin { to { transform: rotate(360deg); } }

        /* City intro banner */
        .city-banner {
          position: fixed;
          bottom: 80px; left: 50%; transform: translateX(-50%);
          z-index: 150;
          background: rgba(12, 12, 12,0.92);
          backdrop-filter: blur(20px);
          border: 1px solid var(--border-strong);
          border-radius: var(--r-lg);
          padding: 16px 28px;
          text-align: center;
          box-shadow: 0 12px 32px rgba(0, 0, 0, 0.7);
          animation: bannerIn 0.4s cubic-bezier(0.16,1,0.3,1) forwards,
                     bannerOut 0.4s ease forwards 2.8s;
          pointer-events: none;
          min-width: 280px;
        }
        @keyframes bannerIn {
          from { opacity: 0; transform: translateX(-50%) translateY(20px) scale(0.95); }
          to   { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
        }
        @keyframes bannerOut {
          from { opacity: 1; }
          to   { opacity: 0; }
        }
        .city-banner-name {
          font-size: 22px; font-weight: 700; letter-spacing: -0.4px;
          color: var(--banner-color, var(--cyan));
          margin-bottom: 2px;
        }
        .city-banner-country {
          font-size: 12px; color: var(--text-secondary);
          margin-bottom: 8px;
        }
        .city-banner-desc {
          font-size: 12px; color: var(--text-dim); line-height: 1.5;
          max-width: 280px;
        }
      `}</style>
    </>
  );
}
