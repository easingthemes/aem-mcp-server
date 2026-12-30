import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.AEM_MCP_HOME = mkdtempSync(join(tmpdir(), 'aem-mcp-test-'));
const {
  cookieHeader, isSessionUsable, looksLikeLoginRedirect,
  saveSession, loadSession, deleteSession, sessionFilePath,
} = await import('../dist/aem/aem.browser-login.js');

const host = 'https://author-example.adobecqms.net';
const inHour = Math.floor(Date.now() / 1000) + 3600;
const cookie = (name, value, extra = {}) => ({ name, value, domain: 'author-example.adobecqms.net', path: '/', expires: inHour, ...extra });

test('isSessionUsable needs a non-expired login-token', () => {
  assert.equal(isSessionUsable(null), false);
  assert.equal(isSessionUsable({ host, cookies: [cookie('other', 'x')], savedAt: 0 }), false);
  assert.equal(isSessionUsable({ host, cookies: [cookie('login-token', 'abc')], savedAt: 0 }), true);
  assert.equal(isSessionUsable({ host, cookies: [cookie('login-token', 'abc', { expires: -1 })], savedAt: 0 }), true);
  assert.equal(isSessionUsable({ host, cookies: [cookie('login-token', 'abc', { expires: 1000 })], savedAt: 0 }), false);
});

test('cookieHeader sends only cookies for the host and path', () => {
  const session = { host, savedAt: 0, cookies: [
    cookie('login-token', 'abc'),
    cookie('affinity', '1', { domain: '.adobecqms.net' }),
    cookie('idp', 'z', { domain: 'login.microsoftonline.com' }),
    cookie('scoped', 's', { path: '/crx' }),
    cookie('old', 'o', { expires: 1000 }),
  ] };
  assert.equal(cookieHeader(session, `${host}/content/dam.json`), 'login-token=abc; affinity=1');
  assert.equal(cookieHeader(session, `${host}/crx/de`), 'login-token=abc; affinity=1; scoped=s');
});

test('looksLikeLoginRedirect detects 401, login page and IdP redirects', () => {
  assert.equal(looksLikeLoginRedirect(host, { status: 401 }), true);
  assert.equal(looksLikeLoginRedirect(host, { status: 200, url: `${host}/content.json` }), false);
  assert.equal(looksLikeLoginRedirect(host, { status: 200, url: `${host}/libs/granite/core/content/login.html?resource=/` }), true);
  assert.equal(looksLikeLoginRedirect(host, { status: 200, url: 'https://login.microsoftonline.com/saml2' }), true);
});

test('session file is private and round-trips', async () => {
  const session = { host: `${host}/`, cookies: [cookie('login-token', 'abc')], savedAt: 1 };
  await saveSession(session);
  assert.equal(statSync(sessionFilePath(host)).mode & 0o777, 0o600);
  assert.deepEqual((await loadSession(host)).cookies, session.cookies);
  assert.equal(await deleteSession(host), true);
  assert.equal(await loadSession(host), null);
});
