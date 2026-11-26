import assert from 'node:assert/strict';
import handler from '../api/_handler.mjs';
import { createHandler } from '../server.mjs';

function mockRes() {
  const r = { status: 0, body: '', headers: {}, writeHead(s, h) { r.status = s; r.headers = h ?? {}; }, end(b) { r.body = b ?? ''; } };
  return r;
}
async function call(h, method, url, body) {
  const req = { method, url, headers: {}, async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)); } };
  const res = mockRes();
  await h(req, res);
  return res;
}

let r = await call(handler, 'GET', '/api/health');
assert.equal(r.status, 200, 'health 200');
const h = JSON.parse(r.body);
assert.ok('llm' in h && 'provider' in h, 'health renvoie llm + provider');

r = await call(handler, 'POST', '/api/analyze', { sentences: ['Une phrase.'] });
assert.equal(r.status, 503, 'analyze 503 sans clé configurée');
assert.match(JSON.parse(r.body).error, /fournisseur/i);

const fake = {
  name: 'fake', model: 'fake-1', available: () => true,
  complete: async ({ user }) => JSON.stringify({ results: [{ i: 0, tension: 0.9, valence: 'menacant', movement: 0.5, place: 'marais' }] }),
};
const h2 = createHandler({ provider: fake });

r = await call(h2, 'POST', '/api/analyze', { sentences: [] });
assert.equal(r.status, 400, 'validation du corps (sentences vide)');

r = await call(h2, 'POST', '/api/analyze', { sentences: ['Le loup hurle dans la nuit.'] });
assert.equal(r.status, 200, 'analyze 200 avec fournisseur');
const a = JSON.parse(r.body);
assert.equal(a.provider, 'fake');
assert.equal(a.results[0].place, 'marais');
assert.equal(a.results[0].tension, 0.9);

r = await call(h2, 'GET', '/api/nope');
assert.equal(r.status, 404, 'route inconnue');

r = await call(h2, 'GET', '/index.html');
assert.equal(r.status, 200, 'statique servie par le handler (mode local)');

r = await call(h2, 'GET', '/server.mjs');
assert.equal(r.status, 404, 'sources serveur non servies');

console.log('OK — handler api (vercel/local) : health, analyze 503/200, validation, statique, blocage sources');
