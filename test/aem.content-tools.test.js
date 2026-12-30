import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MCPRequestHandler } from '../dist/mcp/mcp.aem-handler.js';
import { parseSlingHtmlResponse } from '../dist/aem/aem.fetch.js';
import { filterNodeTree } from '../dist/aem/aem.filter.js';

const LONG = 'x'.repeat(26000);
const slingHtml = (status, message, path) =>
  `<html><head><title>${status} ${message}</title></head><body><h1>${message}</h1><table>` +
  `<tr><td>Status</td><td><div id="Status">${status}</div></td></tr>` +
  `<tr><td>Message</td><td><div id="Message">${message}</div></td></tr>` +
  `<tr><td>Path</td><td><div id="Path">${path}</div></td></tr></table></body></html>`;

// Tree: /content/site/en (page) with jcr:content and a long text; "big" subtree answers 300 on .infinity
const tree = {
  'jcr:primaryType': 'cq:Page',
  'jcr:content': { 'jcr:primaryType': 'cq:PageContent', 'jcr:title': 'English', text: LONG,
    root: { 'jcr:primaryType': 'nt:unstructured', 'sling:resourceType': 'core/container' } },
  child: { 'jcr:primaryType': 'cq:Page', 'jcr:content': { 'jcr:primaryType': 'cq:PageContent', 'jcr:title': 'Child' } },
  big: { 'jcr:primaryType': 'cq:Page', a: { 'jcr:primaryType': 'nt:unstructured', v: 1 }, b: { 'jcr:primaryType': 'nt:unstructured', v: 2 } },
};
const nodeAt = (p) => {
  const rel = p.replace(/^\/content\/site\/en/, '').split('/').filter(Boolean);
  if (!p.startsWith('/content/site/en')) return undefined;
  let n = tree;
  for (const part of rel) { n = n?.[part]; if (!n || typeof n !== 'object') return undefined; }
  return n;
};
const cut = (n, depth) => {
  const out = {};
  for (const [k, v] of Object.entries(n)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) { if (depth > 0) out[k] = cut(v, depth - 1); } else out[k] = v;
  }
  return out;
};

const hits = Array.from({ length: 30 }, (_, i) => ({ path: `/content/site/en/p${i}`, excerpt: '', name: `p${i}` }));
const requests = [];
let server; let host;

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const path = decodeURIComponent(url.pathname);
      requests.push({ method: req.method, path, query: Object.fromEntries(url.searchParams), form: Object.fromEntries(new URLSearchParams(body)) });
      const json = (s, d) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)); };
      const html = (s, d) => { res.writeHead(s, { 'content-type': 'text/html' }); res.end(d); };
      if (path === '/bin/replicate.json') return html(200, slingHtml(200, 'Replication started for ' + new URLSearchParams(body).get('path'), '/bin/replicate'));
      if (path === '/bin/wcmcommand') {
        const f = new URLSearchParams(body);
        return f.get('label') === 'taken' ? html(200, slingHtml(500, 'Version label already exists', f.get('path'))) : html(200, slingHtml(200, 'Version created', f.get('path')));
      }
      if (path === '/bin/querybuilder.json') {
        const q = url.searchParams;
        const limit = Number(q.get('p.limit') ?? 10); const offset = Number(q.get('p.offset') ?? 0);
        const page = limit === -1 ? hits.slice(offset) : hits.slice(offset, offset + limit);
        return json(200, { success: true, results: page.length, total: hits.length, more: false, offset, hits: page });
      }
      const m = path.match(/^(.*?)(?:\.(\d+|infinity))?\.json$/);
      if (req.method === 'GET' && m) {
        const n = nodeAt(m[1]);
        if (!n) return json(404, {});
        if (m[2] === 'infinity') return m[1].endsWith('/big') ? json(300, [`${m[1]}.1.json`]) : json(200, n);
        return json(200, cut(n, Number(m[2] || 0)));
      }
      json(404, {});
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  host = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(() => { requests.length = 0; });
after(() => server.close());

const call = (name, params) => new MCPRequestHandler({ host, user: 'admin', pass: 'admin', auth: 'auto' })
  .handleRequest(name, params).catch((error) => ({ success: false, error }));

test('parseSlingHtmlResponse reads Status, Message and Path', () => {
  assert.deepEqual(parseSlingHtmlResponse(slingHtml(200, 'OK &amp; done', '/x')), { format: 'sling-html', status: 200, message: 'OK & done', path: '/x' });
  assert.equal(parseSlingHtmlResponse('<html><body>no status</body></html>'), null);
});

test('activatePage: an HTML 200 from /bin/replicate is a success, with no fallback call', async () => {
  const res = await call('activatePage', { pagePath: '/content/site/en' });
  assert.equal(res.success, true, String(res.error?.message));
  assert.equal(res.data.response.status, 200);
  assert.match(res.data.response.message, /Replication started/);
  assert.equal(res.data.fallbackUsed, undefined);
  assert.deepEqual(requests.map((r) => r.path), ['/bin/replicate.json']);
});

test('searchContent maps limit/offset, reports total/hasMore/nextOffset, drops empty excerpts and raw', async () => {
  const res = await call('searchContent', { fulltext: 'term', path: '/content/site', limit: 500 });
  assert.equal(res.data.results.length, 30);
  assert.equal(res.data.total, 30);
  assert.equal(res.data.hasMore, false);
  assert.equal(res.data.rawResponse, undefined);
  assert.equal('excerpt' in res.data.results[0], false);
  const q = requests[0].query;
  assert.equal(q['p.limit'], '500');
  assert.equal(q['p.offset'], '0');
  assert.equal(q['p.excerpt'], 'true');
  assert.equal(q.limit, undefined, 'limit is not sent as a predicate');

  const page = await call('searchContent', { path: '/content/site', limit: 10, offset: 10, property: 'jcr:title', 'property.value': 'x' });
  assert.deepEqual([page.data.results.length, page.data.hasMore, page.data.nextOffset], [10, true, 20]);
  assert.equal(requests.at(-1).query.property, 'jcr:title', 'other predicates pass through');

  const all = await call('searchContent', { path: '/content/site', limit: -1, includeRaw: true });
  assert.equal(all.data.results.length, 30);
  assert.equal(all.data.hasMore, false);
  assert.ok(all.data.rawResponse);
});

test('getNodeContent: depth 0 is the node only, depth uses Sling selectors', async () => {
  const d0 = await call('getNodeContent', { path: '/content/site/en', depth: 0 });
  assert.equal(d0.depth, 0);
  assert.equal(requests.at(-1).path, '/content/site/en.json');
  assert.equal(d0.content['jcr:content'], undefined);
  const d2 = await call('getNodeContent', { path: '/content/site/en', depth: 2 });
  assert.equal(requests.at(-1).path, '/content/site/en.2.json');
  assert.equal(d2.content['jcr:content'].root['sling:resourceType'], 'core/container');
  const dflt = await call('getNodeContent', { path: '/content/site/en' });
  assert.equal(dflt.depth, 1);
});

test('getNodeContent: summary lists child nodes', async () => {
  const res = await call('getNodeContent', { path: '/content/site/en', depth: 1, verbosity: 'summary' });
  assert.deepEqual(Object.keys(res.content).sort(), ['big', 'child', 'jcr:content', 'jcr:primaryType']);
  assert.deepEqual(res.content.child, { 'jcr:primaryType': 'cq:Page' });
});

test('getNodeContent: long values are cut with a working hint, maxValueLength 0 returns them whole', async () => {
  const cutRes = await call('getNodeContent', { path: '/content/site/en/jcr:content', depth: 0 });
  assert.match(cutRes.content.text, /^x{500}\.\.\.\[truncated: 26000 characters in total\. For the full value use getNodeContent with maxValueLength: 0, or getProperty\]$/);
  const full = await call('getNodeContent', { path: '/content/site/en/jcr:content', depth: 0, maxValueLength: 0 });
  assert.equal(full.content.text, LONG);
});

test('getProperty returns one value exactly', async () => {
  const res = await call('getProperty', { path: '/content/site/en/jcr:content', name: 'text' });
  assert.equal(res.data.value, LONG);
  assert.equal(res.data.length, 26000);
  const missing = await call('getProperty', { path: '/content/site/en/jcr:content', name: 'nope' });
  assert.equal(missing.success, false);
});

test('createPageVersion posts wcmcommand createVersion and reads the HTML status', async () => {
  const ok = await call('createPageVersion', { pagePath: '/content/site/en', label: 'before-edit', comment: 'backup' });
  assert.equal(ok.success, true, String(ok.error?.message));
  assert.deepEqual(requests.at(-1).form, { cmd: 'createVersion', path: '/content/site/en', label: 'before-edit', comment: 'backup' });
  const taken = await call('createPageVersion', { pagePath: '/content/site/en', label: 'taken' });
  assert.equal(taken.success, false);
  assert.match(taken.error.message, /HTTP 500.*Version label already exists/);
});

test('exportContent writes the subtree to a file, splitting when AEM answers 300', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aem-export-'));
  const file = join(dir, 'en.json');
  const res = await call('exportContent', { path: '/content/site/en/big', file });
  assert.equal(res.success, true, String(res.error?.message));
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), tree.big);
  assert.equal(res.data.splitBecauseTooLarge, 1);
  assert.equal(res.data.nodes, 3);
  assert.equal(JSON.stringify(res).includes('"v"'), false, 'content is not in the response');

  const again = await call('exportContent', { path: '/content/site/en', file });
  assert.match(again.error.message, /File exists/);
  const over = await call('exportContent', { path: '/content/site/en', file, overwrite: true });
  assert.equal(over.success, true);
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))['jcr:content'].text.length, 26000);
  const bad = await call('exportContent', { path: '/content/site/en', file: join(dir, 'x.txt') });
  assert.equal(bad.success, false);
});

test('filterNodeTree keeps child names in summary', () => {
  assert.deepEqual(filterNodeTree({ 'jcr:primaryType': 'a', foo: 'bar', kid: { 'jcr:primaryType': 'b', x: 1 } }, 'summary'),
    { 'jcr:primaryType': 'a', kid: { 'jcr:primaryType': 'b' } });
});

test('--session-cookie prints the saved session cookie for scripts', async () => {
  const home = mkdtempSync(join(tmpdir(), 'aem-mcp-cookie-'));
  const env = { ...process.env, AEM_MCP_HOME: home };
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  const target = 'https://author.example.com';
  assert.throws(() => execFileSync(process.execPath, [cli, '-H', target, '--session-cookie'], { env, stdio: 'pipe' }));
  process.env.AEM_MCP_HOME = home;
  const { saveSession } = await import('../dist/aem/aem.browser-login.js');
  const expires = Math.floor(Date.now() / 1000) + 3600;
  await saveSession({ host: target, savedAt: Date.now(), cookies: [
    { name: 'login-token', value: 'abc', domain: 'author.example.com', path: '/', expires },
    { name: 'affinity', value: '1', domain: '.example.com', path: '/', expires: -1 },
  ] });
  const out = execFileSync(process.execPath, [cli, '-H', `${target}/`, '--session-cookie'], { env, encoding: 'utf8' });
  assert.equal(out.trim(), 'login-token=abc; affinity=1');
});
