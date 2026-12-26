import CitySelector from './CitySelector.jsx';
import GraphicsMenu from './GraphicsMenu.jsx';
import BuildingSearchQuery from './BuildingSearchQuery.jsx';

export default function WorkbenchCockpit({
  city,
  onCityChange,
  onResetOrbit,
  onZoomIn,
  onZoomOut,
  onResetCamera,
  onSlantView,
  onTopView,
  onToggleLayerPanel,
  layerPanelOpen,
  onReturnToLanding,
  onOpenDisputes,
  onOpenStrata,
  onOpenSandbox,
  onOpenExport,
  sidebarOpen = false,
  onOpenPhotogrammetry,
  quality,
  onQualityChange,
  compute,
  onComputeChange,
  allBuildings = [],
  onSelectBuilding,
}) {
  const rightOffset = sidebarOpen ? 408 : 24;

  return (
    <>
      {/* ── Top Bar (Clean & Minimal Header with 3D ULPIN Query Engine) ──────── */}
      <header style={{
        position: 'fixed', top: 0, left: 0, right: 0, zIndex: 90,
        height: 52, padding: '0 24px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        background: 'rgba(0, 0, 0, 0.75)',
        backdropFilter: 'blur(16px)',
        borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
        userSelect: 'none',
      }}>
        {/* Left: Brand + Pilot Selection Tabs */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          {/* Logo */}
          <div
            onClick={onReturnToLanding || onResetOrbit}
            title="Return to Landing Page & Earth Orbit"
            style={{
              display: 'flex', alignItems: 'center', gap: 8,
              fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
              fontWeight: 700, fontSize: 15, letterSpacing: '-0.2px',
              color: '#ffffff', cursor: 'pointer',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e5e5e5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="12 2 2 7 12 12 22 7 12 2"/>
              <polyline points="2 17 12 22 22 17"/>
              <polyline points="2 12 12 17 22 12"/>
            </svg>
            Tesseract
            <span style={{
              fontSize: 10,
              fontWeight: 600,
              padding: '1px 6px',
              borderRadius: 4,
              background: '#262626',
              color: '#a3a3a3',
              border: '1px solid #404040'
            }}>
              3D
            </span>
          </div>

          {/* Back Button to Earth Orbit (when a city is active) */}
          {city && (
            <button
              onClick={onResetOrbit}
              title="Return to Global Earth Space Orbit"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                background: '#202024',
                border: '1px solid #414141',
                color: '#f4f4f5',
                fontSize: 11.5,
                fontWeight: 600,
                padding: '4px 10px',
                borderRadius: 6,
                cursor: 'pointer',
                transition: 'all 0.12s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = '#27272a';
                e.currentTarget.style.borderColor = '#e5e5e5';
                e.currentTarget.style.color = '#e5e5e5';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = '#202024';
                e.currentTarget.style.borderColor = '#414141';
                e.currentTarget.style.color = '#f4f4f5';
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polyline points="15 18 9 12 15 6" />
              </svg>
              <span>Earth Orbit</span>
            </button>
          )}

          {/* Pilot Selection Tabs (Earth Pilot Cities) */}
          <CitySelector city={city} onChange={onCityChange} />
        </div>

        {/* Right Header: When on Earth Orbit, show global search. When inside city, show clean tool actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {!city ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <BuildingSearchQuery
                buildings={allBuildings}
                currentCity={city}
                onSelectBuilding={onSelectBuilding}
                placeholder="Search structure or 3D ULPIN… [/]"
              />
              {/* Drone surveys can be anywhere, so the studio is reachable before picking a city */}
              <button
                onClick={onOpenPhotogrammetry}
                title="Open UAV Survey & Photogrammetry Engine"
                style={{
                  background: '#d4d4d4', border: 'none', color: '#0a0a0a', padding: '5px 10px',
                  borderRadius: 6, fontSize: 11.5, fontWeight: 600, cursor: 'pointer',
                }}
              >
                UAV Drone
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                onClick={onOpenDisputes}
                title="Cadastre Conflict & Overlap Workflows"
                style={{
                  background: '#202024',
                  border: '1px solid #363636',
                  color: '#d4d4d8',
                  padding: '5px 9px',
                  borderRadius: 6,
                  fontSize: 11.5,
                  fontWeight: 500,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  transition: 'all 0.12s ease',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#e5e5e5'; e.currentTarget.style.color = '#ffffff'; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#363636'; e.currentTarget.style.color = '#d4d4d8'; }}
              >
                <span>Examples</span>
              </button>

              <button
                onClick={onOpenStrata}
                title="3D Strata Parcel Breakdown"
                style={{
                  background: '#202024',
                  border: '1px solid #363636',
                  color: '#d4d4d8',
                  padding: '5px 9px',
                  borderRadius: 6,
                  fontSize: 11.5,
                  fontWeight: 500,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  transition: 'all 0.12s ease',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#e5e5e5'; e.currentTarget.style.color = '#ffffff'; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#363636'; e.currentTarget.style.color = '#d4d4d8'; }}
              >
                <span>Strata</span>
              </button>

              <button
                onClick={onOpenSandbox}
                title="OpenAPI Cadastre Endpoint Sandbox"
                style={{
                  background: '#202024',
                  border: '1px solid #363636',
                  color: '#d4d4d8',
                  padding: '5px 9px',
                  borderRadius: 6,
                  fontSize: 11.5,
                  fontWeight: 500,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  transition: 'all 0.12s ease',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#e5e5e5'; e.currentTarget.style.color = '#ffffff'; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#363636'; e.currentTarget.style.color = '#d4d4d8'; }}
              >
                <span>OpenAPI</span>
              </button>

              <button
                onClick={onOpenExport}
                title="Export 3D Cadastre (CityGML / IFC / GeoJSON)"
                style={{
                  background: '#202024',
                  border: '1px solid #363636',
                  color: '#d4d4d8',
                  padding: '5px 9px',
                  borderRadius: 6,
                  fontSize: 11.5,
                  fontWeight: 500,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  transition: 'all 0.12s ease',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#e5e5e5'; e.currentTarget.style.color = '#ffffff'; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#363636'; e.currentTarget.style.color = '#d4d4d8'; }}
              >
                <span>Export</span>
              </button>

              <button
                onClick={onOpenPhotogrammetry}
                title="Open UAV Survey & Photogrammetry Engine"
                style={{
                  background: '#d4d4d4',
                  border: 'none',
                  color: '#0a0a0a',
                  padding: '5px 10px',
                  borderRadius: 6,
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  transition: 'background 0.12s ease',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = '#a3a3a3'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = '#d4d4d4'; }}
              >
                <span>UAV Drone</span>
              </button>
            </div>
          )}
        </div>
      </header>




      {/* ── Bottom Controls ─────────────────────────────────────── */}
      {/* Bottom Left: Layers + Graphics quality */}
      <div style={{ position: 'fixed', left: 24, bottom: 'calc(var(--credit-line) + 10px)', zIndex: 90, display: 'flex', gap: 8 }}>
        <button
          onClick={onToggleLayerPanel}
          style={{
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '8px 16px', borderRadius: 999,
            background: layerPanelOpen ? '#000000' : '#0a0a0c',
            border: layerPanelOpen ? '1px solid rgba(255, 255, 255, 0.40)' : '1px solid rgba(255, 255, 255, 0.14)',
            color: '#ffffff',
            fontFamily: "'Space Grotesk', sans-serif",
            fontSize: 12, fontWeight: 600, cursor: 'pointer',
            backdropFilter: 'blur(12px)',
            boxShadow: '0 4px 20px rgba(0, 0, 0, 0.6)',
            transition: 'all 0.15s',
          }}
          onMouseEnter={e => { e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.35)'; }}
          onMouseLeave={e => { e.currentTarget.style.borderColor = layerPanelOpen ? 'rgba(255, 255, 255, 0.40)' : 'rgba(255, 255, 255, 0.14)'; }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="12 2 2 7 12 12 22 7 12 2"/>
            <polyline points="2 17 12 22 22 17"/>
            <polyline points="2 12 12 17 22 12"/>
          </svg>
          <span>Layers</span>
        </button>
        {quality && <GraphicsMenu quality={quality} onChange={onQualityChange} compute={compute} onComputeChange={onComputeChange} />}
      </div>

      {/* Bottom Right: Zoom & Orientation Controls */}
      <div style={{
        position: 'fixed', right: rightOffset, bottom: 'calc(var(--credit-line) + 10px)', zIndex: 90,
        display: 'flex', alignItems: 'center', gap: 2,
        background: '#0b0b0b',
        backdropFilter: 'blur(16px)',
        border: '1px solid rgba(255, 255, 255, 0.15)',
        borderRadius: 999, padding: '3px 6px',
        boxShadow: '0 4px 20px rgba(0, 0, 0, 0.6)',
        transition: 'right 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
      }}>
        {/* Zoom In */}
        <button
          onClick={onZoomIn}
          title="Zoom In"
          style={{
            background: 'none', border: 'none', color: '#fff',
            width: 28, height: 28, borderRadius: '50%',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19"/>
            <line x1="5" y1="12" x2="19" y2="12"/>
          </svg>
        </button>

        {/* Zoom Out */}
        <button
          onClick={onZoomOut}
          title="Zoom Out"
          style={{
            background: 'none', border: 'none', color: '#fff',
            width: 28, height: 28, borderRadius: '50%',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="5" y1="12" x2="19" y2="12"/>
          </svg>
        </button>

        {/* Divider */}
        <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.15)', margin: '0 2px' }} />

        {/* Slant View */}
        <button
          onClick={onSlantView}
          title="Slant View (45° Oblique)"
          style={{
            background: 'none', border: 'none', color: '#a1a1aa',
            width: 28, height: 28, borderRadius: '50%',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
            transition: 'color 0.12s',
          }}
          onMouseEnter={e => { e.currentTarget.style.color = '#e5e5e5'; }}
          onMouseLeave={e => { e.currentTarget.style.color = '#a1a1aa'; }}
        >
          {/* Mountain / oblique angle icon */}
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="3 20 9 4 15 14 19 9 21 20 3 20"/>
          </svg>
        </button>

        {/* Top View */}
        <button
          onClick={onTopView}
          title="Top View (Nadir / Map View)"
          style={{
            background: 'none', border: 'none', color: '#a1a1aa',
            width: 28, height: 28, borderRadius: '50%',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
            transition: 'color 0.12s',
          }}
          onMouseEnter={e => { e.currentTarget.style.color = '#e5e5e5'; }}
          onMouseLeave={e => { e.currentTarget.style.color = '#a1a1aa'; }}
        >
          {/* Grid / top-down map icon */}
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2"/>
            <line x1="3" y1="9" x2="21" y2="9"/>
            <line x1="3" y1="15" x2="21" y2="15"/>
            <line x1="9" y1="3" x2="9" y2="21"/>
            <line x1="15" y1="3" x2="15" y2="21"/>
          </svg>
        </button>

        {/* Divider */}
        <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.15)', margin: '0 2px' }} />

        {/* Reset Camera */}
        <button
          onClick={onResetCamera}
          title="Reset Orientation"
          style={{
            background: 'none', border: 'none', color: '#fff',
            width: 28, height: 28, borderRadius: '50%',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.19"/>
          </svg>
        </button>
      </div>

      {/* Reticle Pulse Animation */}
      <style>{`
        @keyframes reticlePulse {
          0%   { transform: scale(1); opacity: 0.85; }
          100% { transform: scale(1.08); opacity: 1; }
        }
      `}</style>
    </>
  );
}
