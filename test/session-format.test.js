// Guards the saved SSO session file: dx-aem-flow (and other tools) read it.
// If this test fails, the change breaks those readers: treat it as a breaking change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'aem-mcp-format-'));
process.env.AEM_MCP_HOME = home;
const { sessionFilePath, saveSession, toSession } = await import('../dist/aem/aem.browser-login.js');

const host = 'https://author-example.adobecqms.net';
const expectedKey = createHash('sha256').update(host).digest('hex').slice(0, 16);
const expectedPath = join(home, 'sessions', `${expectedKey}.json`);

test('path: ${AEM_MCP_HOME}/sessions/<first 16 hex of sha256(host)>.json', () => {
  assert.match(expectedKey, /^[0-9a-f]{16}$/);
  assert.equal(sessionFilePath(host), expectedPath);
  assert.equal(sessionFilePath(`${host}/`), expectedPath, 'trailing slash is removed before hashing');
  assert.equal(sessionFilePath(`${host}///`), expectedPath);
});

test('path: default home is ~/.aem-mcp', async () => {
  const { homedir } = await import('node:os');
  delete process.env.AEM_MCP_HOME;
  try {
    assert.equal(sessionFilePath(host), join(homedir(), '.aem-mcp', 'sessions', `${expectedKey}.json`));
  } finally {
    process.env.AEM_MCP_HOME = home;
  }
});

test('content: { host, cookies: [{ name, value, domain, path, expires }], savedAt }', async () => {
  // A Playwright cookie carries more fields; only the documented ones are saved.
  const playwrightCookie = {
    name: 'login-token', value: 'abc%3Adef', domain: 'author-example.adobecqms.net', path: '/',
    expires: 1767225600.5, httpOnly: true, secure: true, sameSite: 'Lax',
  };
  await saveSession(toSession(`${host}/`, [playwrightCookie, { ...playwrightCookie, name: 'affinity', value: '1', expires: -1 }], 1767182400000));

  const file = JSON.parse(readFileSync(expectedPath, 'utf8'));
  assert.deepEqual(Object.keys(file).sort(), ['cookies', 'host', 'savedAt']);
  assert.equal(file.host, host);
  assert.equal(file.savedAt, 1767182400000);
  assert.equal(file.cookies.length, 2);
  for (const c of file.cookies) {
    assert.deepEqual(Object.keys(c).sort(), ['domain', 'expires', 'name', 'path', 'value']);
    assert.equal(typeof c.name, 'string');
    assert.equal(typeof c.value, 'string');
    assert.equal(typeof c.domain, 'string');
    assert.equal(typeof c.path, 'string');
    assert.equal(typeof c.expires, 'number');
  }
  assert.deepEqual(file.cookies[0], { name: 'login-token', value: 'abc%3Adef', domain: 'author-example.adobecqms.net', path: '/', expires: 1767225600.5 });
  assert.equal(file.cookies[1].expires, -1);
  assert.equal(statSync(expectedPath).mode & 0o777, 0o600);
});
