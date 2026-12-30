import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { MCPRequestHandler } from '../dist/mcp/mcp.aem-handler.js';
import { tools } from '../dist/mcp/mcp.tools.js';
import { describeAEMErrorBody, handleAEMHttpError } from '../dist/aem/aem.errors.js';

// Minimal Sling for DAM: GET <path>.json / .1.json / jcr:content.1.json, POST create / :operation=delete.
// The DAM root folder is nt:folder: it only accepts hierarchy nodes, like on AMS.
let nodes;
const requests = [];
let failNext = null; // { status, body, times }
let server; let host;

const reset = () => {
  nodes = new Map([
    ['/content/dam', { 'jcr:primaryType': 'nt:folder' }],
    ['/content/dam/site', { 'jcr:primaryType': 'nt:folder' }],
    ['/content/dam/site/jcr:content', { 'jcr:primaryType': 'nt:unstructured', 'jcr:title': 'Site' }],
    ['/content/dam/site/logo.png', { 'jcr:primaryType': 'dam:Asset', 'jcr:created': 'Mon Jan 05 2026 10:00:00 GMT+0000' }],
    ['/content/dam/site/logo.png/jcr:content', { 'jcr:primaryType': 'dam:AssetContent', 'jcr:lastModified': 'Tue Jan 06 2026 10:00:00 GMT+0000' }],
    ['/content/dam/site/logo.png/jcr:content/metadata', { 'jcr:primaryType': 'nt:unstructured', 'dc:title': ['Logo'], 'dc:format': 'image/png' }],
    ['/content/dam/site/sub', { 'jcr:primaryType': 'sling:OrderedFolder' }],
    ['/content/dam/site/sub/jcr:content', { 'jcr:primaryType': 'nt:unstructured', 'jcr:title': 'Sub folder' }],
  ]);
  requests.length = 0;
  failNext = null;
};

const childrenOf = (p) => [...nodes.keys()].filter((k) => k.startsWith(`${p}/`) && !k.slice(p.length + 1).includes('/'));
const render = (p, depth) => {
  const out = { ...nodes.get(p) };
  if (depth > 0) for (const c of childrenOf(p)) out[c.slice(p.length + 1)] = render(c, depth - 1);
  return out;
};

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      requests.push({ method: req.method, path, body });
      const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
      if (failNext && failNext.times-- > 0) {
        res.writeHead(failNext.status, { 'content-type': failNext.type || 'application/json' });
        return res.end(failNext.body);
      }
      if (req.method === 'GET') {
        const m = path.match(/^(.*?)(?:\.(\d))?\.json$/);
        if (!m || !nodes.has(m[1])) return json(404, {});
        return json(200, render(m[1], Number(m[2] || 0)));
      }
      if (req.method === 'POST') {
        const form = Object.fromEntries(new URLSearchParams(body));
        if (form[':operation'] === 'delete') {
          for (const k of [...nodes.keys()]) if (k === path || k.startsWith(`${path}/`)) nodes.delete(k);
          return json(200, { 'status.code': 200 });
        }
        const parent = path.slice(0, path.lastIndexOf('/'));
        const type = form['jcr:primaryType'] || 'nt:unstructured';
        if (nodes.get(parent)?.['jcr:primaryType'] === 'nt:folder' && !/Folder$|dam:Asset/.test(type)) {
          return json(500, {
            'status.code': 500,
            'status.message': `org.apache.sling.api.resource.PersistenceException: Unable to create node at ${path}`,
            title: `Error while processing ${path}`,
            error: { class: 'javax.jcr.nodetype.ConstraintViolationException', message: 'No matching child node definition' },
          });
        }
        nodes.set(path, { 'jcr:primaryType': type });
        if (form['jcr:content/jcr:primaryType']) nodes.set(`${path}/jcr:content`, { 'jcr:primaryType': form['jcr:content/jcr:primaryType'], 'jcr:title': form['jcr:content/jcr:title'] });
        return json(201, { path });
      }
      json(405, { 'status.message': 'Method not allowed' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  host = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(reset);
after(() => server.close());

const handler = () => new MCPRequestHandler({ host, user: 'admin', pass: 'admin', auth: 'auto' });
const call = (name, params) => handler().handleRequest(name, params).catch((error) => ({ success: false, error }));
const posts = () => requests.filter((r) => r.method === 'POST');

test('new tools are listed', () => {
  for (const name of ['createAssetFolder', 'listAssets']) assert.ok(tools.some((t) => t.name === name), name);
});

test('create a folder under an nt:folder parent, then delete it', async () => {
  const created = await call('createAssetFolder', { parentPath: '/content/dam/site', name: 'mcp-test', title: 'MCP test' });
  assert.equal(created.success, true, JSON.stringify(created.error?.message));
  assert.equal(nodes.get('/content/dam/site/mcp-test')['jcr:primaryType'], 'sling:OrderedFolder');
  assert.equal(nodes.get('/content/dam/site/mcp-test/jcr:content')['jcr:title'], 'MCP test');

  const deleted = await call('deleteAsset', { assetPath: '/content/dam/site/mcp-test' });
  assert.equal(deleted.success, true, JSON.stringify(deleted.error?.message));
  assert.equal(nodes.has('/content/dam/site/mcp-test'), false);
  assert.equal(requests.some((r) => r.method === 'DELETE'), false, 'uses Sling POST delete, not HTTP DELETE');
});

test('createAssetFolder refuses bad input, a missing parent and an existing node without posting', async () => {
  for (const params of [
    { parentPath: '/content/site', name: 'x' },
    { parentPath: '/content/dam/site', name: 'Bad Name' },
    { parentPath: '/content/dam/missing', name: 'x' },
    { parentPath: '/content/dam/site', name: 'sub' },
  ]) {
    const res = await call('createAssetFolder', params);
    assert.equal(res.success, false, JSON.stringify(params));
  }
  assert.equal(posts().length, 0);
});

test('deleteAsset: missing path is a clear not-found, outside DAM is refused', async () => {
  const missing = await call('deleteAsset', { assetPath: '/content/dam/site/nope' });
  assert.match(missing.error.message, /not found/i);
  const outside = await call('deleteAsset', { assetPath: '/content/site/en' });
  assert.match(outside.error.message, /only deletes under \/content\/dam/);
  assert.equal(posts().length, 0);
});

test('updateAsset: missing path fails clearly, fileContent is refused, metadata still works', async () => {
  const missing = await call('updateAsset', { assetPath: '/content/dam/site/nope' });
  assert.match(missing.error.message, /createAssetFolder/);
  const file = await call('updateAsset', { assetPath: '/content/dam/site/logo.png', fileContent: 'abc' });
  assert.match(file.error.message, /fileContent is not supported/);
  assert.equal(posts().length, 0);
});

test('a failing write returns AEM status and message at once, without retries', async () => {
  failNext = { times: 5, status: 500, body: JSON.stringify({
    'status.code': 500,
    'status.message': 'org.apache.sling.api.resource.PersistenceException: Unable to create node at /content/dam/site/x',
    error: { class: 'javax.jcr.nodetype.ConstraintViolationException', message: 'No matching child node definition' },
  }) };
  const start = Date.now();
  // nodeExists sees the 500 first: deterministic error, must not be retried
  const res = await call('createAssetFolder', { parentPath: '/content/dam/site', name: 'x' });
  const ms = Date.now() - start;
  assert.equal(res.success, false);
  assert.match(res.error.message, /HTTP 500/);
  assert.match(res.error.message, /PersistenceException: Unable to create node/);
  assert.match(res.error.message, /ConstraintViolationException/);
  assert.equal(requests.length, 1, 'one request, no retry');
  assert.ok(ms < 3000, `took ${ms}ms`);
});

test('503 is retried quickly, then succeeds', async () => {
  failNext = { times: 1, status: 503, type: 'text/html', body: '<html><body>busy</body></html>' };
  const start = Date.now();
  const res = await call('listAssets', { path: '/content/dam/site' });
  assert.equal(res.success, true, JSON.stringify(res.error?.message));
  assert.ok(Date.now() - start < 5000);
});

test('listAssets returns type, title, MIME type and last modified, with paging', async () => {
  const res = await call('listAssets', { path: '/content/dam/site/' });
  assert.equal(res.success, true, JSON.stringify(res.error?.message));
  assert.equal(res.data.total, 2);
  assert.equal(res.data.hasMore, false);
  assert.deepEqual(res.data.items, [
    { name: 'logo.png', path: '/content/dam/site/logo.png', type: 'asset', primaryType: 'dam:Asset', title: 'Logo', mimeType: 'image/png', lastModified: 'Tue Jan 06 2026 10:00:00 GMT+0000' },
    { name: 'sub', path: '/content/dam/site/sub', type: 'folder', primaryType: 'sling:OrderedFolder', title: 'Sub folder', mimeType: null, lastModified: null },
  ]);
  const page = await call('listAssets', { path: '/content/dam/site', limit: 1, offset: 1 });
  assert.deepEqual(page.data.items.map((i) => i.name), ['sub']);
  const outside = await call('listAssets', { path: '/content/site' });
  assert.equal(outside.success, false);
});

test('describeAEMErrorBody reads Sling JSON, Sling HTML and plain text', () => {
  assert.equal(describeAEMErrorBody(JSON.stringify({ 'status.message': 'boom', error: { class: 'x.Y', message: 'why' } })), 'boom - x.Y - why');
  const html = '<html><head><title>500 Unable to create node</title></head><body><div id="Status">500</div><div id="Message">javax.jcr.nodetype.ConstraintViolationException: No matching child</div></body></html>';
  assert.equal(describeAEMErrorBody(html), 'javax.jcr.nodetype.ConstraintViolationException: No matching child - 500 Unable to create node');
  assert.equal(describeAEMErrorBody('plain'), 'plain');
  assert.equal(describeAEMErrorBody(''), '');
  assert.ok(describeAEMErrorBody('x'.repeat(5000)).length <= 303);
});

test('retry policy: only transient errors are recoverable', () => {
  const err = (status) => handleAEMHttpError({ response: { status, data: '' } }, 'op');
  for (const s of [400, 403, 404, 409, 500]) assert.equal(err(s).recoverable, false, String(s));
  for (const s of [502, 503, 504, 429]) assert.equal(err(s).recoverable, true, String(s));
  assert.ok(err(429).retryAfter <= 5000);
  assert.equal(handleAEMHttpError({ message: 'x', cause: { code: 'ECONNRESET' } }, 'op').recoverable, true);
  assert.equal(handleAEMHttpError({ name: 'AbortError', message: 'aborted' }, 'op').recoverable, false);
});
