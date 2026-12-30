import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { MCPRequestHandler } from '../dist/mcp/mcp.aem-handler.js';
import { tools } from '../dist/mcp/mcp.tools.js';

// Minimal Sling: GET <path>.json, POST creates a node, DAM folders refuse non-hierarchy children
const nodes = new Map([['/content/dam', 'sling:OrderedFolder'], ['/content/dam/site', 'sling:OrderedFolder']]);
const posts = [];
let server; let host;

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
      if (req.method === 'GET' && path.endsWith('.json')) {
        const p = path.slice(0, -5);
        return nodes.has(p) ? json(200, { 'jcr:primaryType': nodes.get(p) }) : json(404, {});
      }
      if (req.method === 'POST') {
        const form = Object.fromEntries(new URLSearchParams(body));
        posts.push({ path, form });
        const type = form['jcr:primaryType'] || 'nt:unstructured';
        if (!/Folder$/.test(type)) return json(500, { 'status.message': 'only accepts hierarchy nodes' });
        nodes.set(path, type);
        return json(201, { path });
      }
      json(405, {});
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  host = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const handler = () => new MCPRequestHandler({ host, user: 'admin', pass: 'admin', auth: 'auto' });

test('createAssetFolder is listed as a tool', () => {
  assert.ok(tools.some((t) => t.name === 'createAssetFolder'));
});

test('createAssetFolder creates a sling:OrderedFolder with a title', async () => {
  const res = await handler().handleRequest('createAssetFolder', { parentPath: '/content/dam/site/', name: 'mcp-sso-test', title: 'MCP SSO test' });
  assert.equal(res.success, true);
  assert.equal(res.data.folderPath, '/content/dam/site/mcp-sso-test');
  assert.deepEqual(posts.at(-1), {
    path: '/content/dam/site/mcp-sso-test',
    form: { 'jcr:primaryType': 'sling:OrderedFolder', 'jcr:content/jcr:primaryType': 'nt:unstructured', 'jcr:content/jcr:title': 'MCP SSO test' },
  });
});

test('createAssetFolder refuses bad input, a missing parent and an existing node', async () => {
  const h = handler();
  const count = posts.length;
  for (const params of [
    { parentPath: '/content/site', name: 'x' },
    { parentPath: '/content/dam/site', name: 'Bad Name' },
    { parentPath: '/content/dam/missing', name: 'x' },
    { parentPath: '/content/dam/site', name: 'mcp-sso-test' },
  ]) {
    const res = await h.handleRequest('createAssetFolder', params).catch((e) => ({ success: false, error: e }));
    assert.equal(res.success, false, JSON.stringify(params));
  }
  assert.equal(posts.length, count, 'nothing was posted');
});

test('updateAsset on a missing path fails clearly instead of creating a node', async () => {
  const count = posts.length;
  const res = await handler().handleRequest('updateAsset', { assetPath: '/content/dam/site/nope', metadata: { 'dc:title': 'x' } })
    .catch((e) => ({ success: false, error: e }));
  assert.equal(res.success, false);
  assert.match(JSON.stringify(res.error?.message ?? res.error), /createAssetFolder/);
  assert.equal(posts.length, count);
});
