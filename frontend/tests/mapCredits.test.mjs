// Google, Cesium and Esri let us use their maps only if their credits are visible. They once went into an element that was never on the page.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

test('the credits of the map go into an element of the page', () => {
  const viewer = read('components/CesiumViewer.jsx');
  assert.match(viewer, /creditContainer:\s+creditsRef\.current/);
  assert.match(viewer, /<div ref={creditsRef} id="map-credits"/);
  assert.equal(viewer.match(/showCreditsOnScreen:\s+true/g)?.length, 2);   // Google and OpenStreetMap buildings
});

test('no style hides the credits', () => {
  const rules = read('index.css').match(/#map-credits[^{]*{[^}]*}|[^{}]*cesium-(widget-)?credit[^{]*{[^}]*}/g);
  assert.ok(rules.length > 0);
  for (const rule of rules) assert.doesNotMatch(rule, /display:\s*none|visibility:\s*hidden|opacity:\s*0[;\s]/);
});
