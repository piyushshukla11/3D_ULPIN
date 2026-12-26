import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRegistry, failureName, RegistryError } from '../src/utils/registryClient.js';
import { boxSolid, signedVolume } from '../src/utils/geometry.js';

async function withServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
}
const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

test('an unreachable server is an error, not an invented answer', async () => {
  const call = createRegistry('http://127.0.0.1:9');
  await assert.rejects(call('/allocate', {}), e => e instanceof RegistryError && e.status === 0 && /not reachable/.test(e.message));
});

test('a slow server is an error too', async () => {
  await withServer(() => {}, async (url) => {
    await assert.rejects(createRegistry(url, 50)('/lineage/x'), e => e.status === 0);
  });
});

test('a refusal keeps the reason given by the server', async () => {
  await withServer((_, res) => json(res, 422, { detail: 'geometry is not closed' }), async (url) => {
    await assert.rejects(createRegistry(url)('/allocate', {}), e => e.status === 422 && e.message === 'geometry is not closed');
  });
  await withServer((_, res) => json(res, 422, { detail: [{ loc: ['body', 'cls'], msg: 'unknown class' }] }), async (url) => {
    await assert.rejects(createRegistry(url)('/allocate', {}), e => e.message === 'cls: unknown class');
  });
});

test('an answer is passed through unchanged', async () => {
  await withServer((_, res) => json(res, 200, { rid: 'X' }), async (url) => {
    assert.deepEqual(await createRegistry(url)('/resolve/X'), { rid: 'X' });
  });
});

test('the sandbox box is closed, points outwards and sits where it was asked to', () => {
  const box = boxSolid({ width: 10, depth: 8, height: 3, x: 5, y: -2, z: 6 });
  assert.ok(Math.abs(signedVolume(box) - 240) < 1e-9);
  assert.deepEqual(box.vertices[0], [5, -2, 6]);
  assert.deepEqual(box.vertices[7], [15, 6, 9]);
  const edges = new Map();
  for (const [a, b, c] of box.faces) for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(`${p}-${q}`, true);
  for (const key of edges.keys()) assert.ok(edges.has(key.split('-').reverse().join('-')));
});

test('a failure gets a short name', () => {
  assert.equal(failureName({ status: 0 }), 'NO SERVER');
  assert.equal(failureName({ status: 403 }), 'READ-ONLY');
  assert.equal(failureName({ status: 422 }), 'HTTP 422');
});
