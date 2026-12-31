import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AEMFetch } from '../dist/aem/aem.fetch.js';
import { ContentFragmentManager } from '../dist/aem/aem.content-fragments.js';

// Mock of the AEMaaCS CF API (/adobe/sites/cf). Any route, body or header outside the spec gets an error.
const ID = '6d980e6a-c9e7-444b-af43-5503c46a061c';
const PATH = '/content/dam/site/cf/hero';
const MODEL = '/conf/site/settings/dam/cfm/models/hero';
const MODEL_ID = Buffer.from(MODEL).toString('base64url');
const FRAGMENTS = '/adobe/sites/cf/fragments';
const ONE = `${FRAGMENTS}/${ID}`;

let fragment; let variations; let pages; let version; let requests; let conflict; let failPatch;
let server; let manager;

const reset = () => {
  version = 1; requests = []; conflict = false; failPatch = false;
  pages = Array.from({ length: 120 }, (_, i) => ({ id: `id-${i}`, path: `/content/dam/site/cf/f${i}`, title: `F${i}`, status: 'DRAFT', model: { path: MODEL } }));
  fragment = {
    id: ID, path: PATH, title: 'Hero', status: 'DRAFT', model: { id: MODEL_ID, path: MODEL }, created: {},
    fields: [
      { name: 'headline', type: 'text', multiple: false, values: ['Hi'] },
      { name: 'topics', type: 'enumeration', multiple: true, values: ['a', 'b'] },
      { name: 'data', type: 'long-text', multiple: false, values: ['{"a":1}'] },
      { name: 'json', type: 'json', multiple: false, values: [{ a: 1 }] },
      { name: 'empty', type: 'text', multiple: false },
    ],
  };
  variations = { summer: { name: 'summer', title: 'Summer', fields: structuredClone(fragment.fields) } };
};

const applyPatch = (target, ops) => {
  for (const { op, path, value } of ops) {
    const keys = path.slice(1).split('/');
    const last = keys.pop();
    const node = keys.reduce((n, k) => n[k], target);
    if (op === 'replace' && !(last in node)) throw new Error(`replace on missing ${path}`);
    node[last] = value;
  }
};

function route(req, url, body) {
  const etag = `"v${version}"`;
  const { method } = req;
  const p = url.pathname;
  const q = url.searchParams;
  const checkMatch = () => {
    if (!req.headers['if-match']) return [428, { title: 'If-Match required' }];
    if (conflict || req.headers['if-match'] !== etag) return [412, { title: 'Precondition Failed' }];
    return null;
  };
  const patch = (target) => {
    if (req.headers['content-type'] !== 'application/json-patch+json') return [415, {}];
    if (failPatch) return [400, { title: 'Bad value' }];
    const bad = checkMatch();
    if (bad) return bad;
    applyPatch(target, body); version += 1;
    return [200, target];
  };
  if (method === 'GET' && (p === FRAGMENTS || p === `${FRAGMENTS}/search`)) {
    for (const k of q.keys()) if (!['path', 'limit', 'cursor', 'projection', 'query'].includes(k)) return [400, { title: `unknown ${k}` }];
    const limit = Number(q.get('limit') || 50);
    if (limit < 1 || limit > 50) return [400, { title: 'limit' }];
    if (q.get('path') === PATH) return [200, { items: [fragment] }];
    const start = Number(q.get('cursor') || 0);
    const next = start + limit;
    return [200, { items: pages.slice(start, next), ...(next < pages.length && { cursor: String(next) }) }];
  }
  if (method === 'GET' && p === `/adobe/sites/cf/models/${MODEL_ID}`) {
    return [200, { fields: [{ name: 'headline', type: 'text', multiple: false }, { name: 'topics', type: 'enumeration', multiple: true }, { name: 'data', type: 'long-text', mimeType: 'text/plain' }] }];
  }
  if (method === 'POST' && p === FRAGMENTS) return [201, { id: ID, path: `/content/dam${body.parentPath}/${body.name}` }];
  if (p === ONE) {
    if (method === 'GET') return [200, { ...fragment, variations: Object.values(variations) }, etag];
    if (method === 'PATCH') return patch(fragment);
    if (method === 'DELETE') return checkMatch() || [204];
  }
  if (method === 'POST' && p === `${ONE}/variations`) {
    if (Object.keys(body).some((k) => !['title', 'description'].includes(k))) return [400, { title: 'unknown property' }];
    const name = body.title.toLowerCase().replace(/ /g, '-');
    variations[name] = { name, title: body.title, fields: structuredClone(fragment.fields) };
    return [201, variations[name], etag];
  }
  const name = p.startsWith(`${ONE}/variations/`) && decodeURIComponent(p.slice(ONE.length + 12));
  if (name && variations[name]) {
    if (method === 'GET') return [200, variations[name], etag];
    if (method === 'PATCH') return patch(variations[name]);
    if (method === 'DELETE') { const bad = checkMatch(); if (bad) return bad; delete variations[name]; return [204]; }
  }
  return [404, { title: `No route ${method} ${p}` }];
}

before(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const body = raw ? JSON.parse(raw) : undefined;
      requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body });
      const [status, data, etag] = route(req, url, body);
      res.writeHead(status, { 'content-type': 'application/json', ...(etag && { etag }) });
      res.end(data ? JSON.stringify(data) : undefined);
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const fetcher = new AEMFetch({ host: `http://127.0.0.1:${server.address().port}`, auth: { username: 'u', password: 'p' }, timeout: 5000 });
  await fetcher.init();
  manager = new ContentFragmentManager(fetcher, true);
});
after(() => server.close());
beforeEach(reset);

test('get resolves the path to an ID and keeps all values of multi fields', async () => {
  const { data } = await manager.getContentFragment(PATH);
  assert.equal(data.path, PATH);
  assert.equal(data.fields[0].value, 'Hi');
  assert.deepEqual(data.fields[1].value, ['a', 'b']);
  assert.equal(data.variations[0].name, 'summer');
  assert.equal(requests.at(-1).path, ONE);
});

test('get of a folder or unknown path is not found', async () => {
  await assert.rejects(manager.getContentFragment('/content/dam/site/cf'), { code: 'RESOURCE_NOT_FOUND' });
});

test('list sends path and pages with a cursor', async () => {
  const first = (await manager.listContentFragments({ path: '/content/dam/site/cf' })).data;
  assert.equal(first.fragments.length, 20);
  assert.equal(first.totalCount, undefined);
  assert.deepEqual(requests[0].query, { path: '/content/dam/site/cf', limit: '20' });
  const second = (await manager.listContentFragments({ path: '/content/dam/site/cf', cursor: first.cursor })).data;
  assert.equal(second.fragments[0].title, 'F20');
});

test('list supports offset and limits above the API page size', async () => {
  const { data } = await manager.listContentFragments({ path: '/content/dam/site/cf', offset: 45, limit: 100 });
  assert.equal(data.fragments[0].title, 'F45');
  assert.equal(data.fragments.length, 75);
  assert.equal(data.totalCount, 120);
  assert.equal(data.cursor, undefined);
});

test('list with a model uses the search API with the model ID', async () => {
  await manager.listContentFragments({ path: '/content/dam/site/cf', model: MODEL });
  assert.equal(requests[0].path, `${FRAGMENTS}/search`);
  assert.deepEqual(JSON.parse(requests[0].query.query), { filter: { path: '/content/dam/site/cf', modelIds: [MODEL_ID] } });
});

test('create sends modelId, relative parentPath and typed fields', async () => {
  const res = await manager.manageContentFragment({ action: 'create', parentPath: '/content/dam/site/cf', title: 'New One', model: MODEL, fields: { headline: 5, topics: ['a'], data: { x: 1 } } });
  assert.equal(res.data.path, '/content/dam/site/cf/new-one');
  assert.deepEqual(requests.at(-1).body, {
    title: 'New One', name: 'new-one', modelId: MODEL_ID, parentPath: '/site/cf',
    fields: [
      { name: 'headline', type: 'text', multiple: false, values: ['5'] },
      { name: 'topics', type: 'enumeration', multiple: true, values: ['a'] },
      { name: 'data', type: 'long-text', multiple: false, mimeType: 'text/plain', values: ['{"x":1}'] },
    ],
  });
});

test('create with an unknown field names the available ones and writes nothing', async () => {
  await assert.rejects(
    manager.manageContentFragment({ action: 'create', parentPath: '/content/dam/site', title: 'X', model: MODEL, fields: { nope: 1 } }),
    /"nope" does not exist.*headline, topics, data/,
  );
  assert.ok(requests.every((r) => r.method === 'GET'));
});

test('update patches only the given values', async () => {
  await manager.manageContentFragment({ action: 'update', fragmentPath: PATH, title: 'T', description: 'D', fields: { topics: ['c'], empty: 'x' } });
  assert.equal(fragment.title, 'T');
  assert.equal(fragment.description, 'D');
  assert.deepEqual(fragment.fields[1].values, ['c']);
  assert.deepEqual(fragment.fields[4].values, ['x']);
  assert.deepEqual(fragment.fields[0].values, ['Hi']);
});

test('update reports a concurrent change', async () => {
  conflict = true;
  await assert.rejects(manager.manageContentFragment({ action: 'update', fragmentPath: PATH, title: 'T' }), /changed by someone else/);
});

test('mergeJsonField keeps the text or object form of the field', async () => {
  for (const field of ['data', 'json']) {
    const { data } = await manager.manageContentFragment({ action: 'mergeJsonField', fragmentPath: PATH, field, merge: { b: 2 } });
    assert.deepEqual(data.added, ['b']);
  }
  assert.deepEqual(fragment.fields[2].values, ['{"a":1,"b":2}']);
  assert.deepEqual(fragment.fields[3].values, [{ a: 1, b: 2 }]);
});

test('delete sends the ETag, unlinks only with force, and refuses published fragments', async () => {
  await manager.manageContentFragment({ action: 'delete', fragmentPath: PATH });
  assert.deepEqual(requests.at(-1), { method: 'DELETE', path: ONE, query: {}, body: undefined });
  await manager.manageContentFragment({ action: 'delete', fragmentPath: PATH, force: true });
  assert.deepEqual(requests.at(-1).query, { unlinkReferences: 'true' });
  fragment.status = 'PUBLISHED';
  requests.length = 0;
  await assert.rejects(manager.manageContentFragment({ action: 'delete', fragmentPath: PATH }), /unpublish it first/);
  assert.ok(requests.every((r) => r.method === 'GET'));
});

test('variation create, update and delete', async () => {
  const base = { fragmentPath: PATH, variationName: 'winter-26' };
  const res = await manager.manageContentFragmentVariation({ ...base, action: 'create', title: 'Winter 2026', fields: { headline: 'Cold' } });
  assert.equal(res.data.variationName, 'winter-26');
  assert.equal(variations['winter-26'].title, 'Winter 2026');
  assert.deepEqual(variations['winter-26'].fields[0].values, ['Cold']);
  await manager.manageContentFragmentVariation({ ...base, action: 'update', fields: { headline: 'Warm' } });
  assert.deepEqual(variations['winter-26'].fields[0].values, ['Warm']);
  assert.deepEqual(fragment.fields[0].values, ['Hi']);
  await manager.manageContentFragmentVariation({ ...base, action: 'delete' });
  assert.equal(variations['winter-26'], undefined);
});

test('variation create says when only the second step failed', async () => {
  failPatch = true;
  await assert.rejects(
    manager.manageContentFragmentVariation({ action: 'create', fragmentPath: PATH, variationName: 'x', title: 'X title' }),
    /"x" was created, but/,
  );
});
