import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInstanceEntry, InstanceRegistry } from '../dist/mcp/mcp.instances.js';

const basic = (name, host, user, pass) => ({ name, host, user, pass, auth: 'auto' });
const sso = (name, host) => ({ name, host, auth: 'browser' });

// [entry, expected in auto mode, expected in browser mode]
const cases = [
  ['local:http://localhost:4502:admin:admin', basic('local', 'http://localhost:4502', 'admin', 'admin'), sso('local', 'http://localhost:4502')],
  ['qa:https://qa-author.example.com', sso('qa', 'https://qa-author.example.com'), sso('qa', 'https://qa-author.example.com')],
  ['qa:https://qa-author.example.com:8443', sso('qa', 'https://qa-author.example.com:8443'), sso('qa', 'https://qa-author.example.com:8443')],
  ['qa:https://qa-author.example.com:8443:bob:s3cr3t', basic('qa', 'https://qa-author.example.com:8443', 'bob', 's3cr3t'), sso('qa', 'https://qa-author.example.com:8443')],
  ['qa:https://qa-author.example.com:bob:p:a:ss', basic('qa', 'https://qa-author.example.com', 'bob', 'p:a:ss'), sso('qa', 'https://qa-author.example.com')],
  ['local:http://localhost:4502', basic('local', 'http://localhost:4502', 'admin', 'admin'), sso('local', 'http://localhost:4502')],
  ['loop:http://127.0.0.1:4502', basic('loop', 'http://127.0.0.1:4502', 'admin', 'admin'), sso('loop', 'http://127.0.0.1:4502')],
  ['local:localhost:4502', basic('local', 'http://localhost:4502', 'admin', 'admin'), sso('local', 'http://localhost:4502')],
  ['local:localhost:4502:author:pw', basic('local', 'http://localhost:4502', 'author', 'pw'), sso('local', 'http://localhost:4502')],
  ['dev:dev.example.com:4502:bob:x:y', basic('dev', 'http://dev.example.com:4502', 'bob', 'x:y'), sso('dev', 'http://dev.example.com:4502')],
  ['dev:dev.example.com', sso('dev', 'http://dev.example.com'), sso('dev', 'http://dev.example.com')],
];

for (const [entry, auto, browser] of cases) {
  test(`auto: ${entry}`, () => assert.deepEqual(parseInstanceEntry(entry, 'auto'), auto));
  test(`browser: ${entry}`, () => assert.deepEqual(parseInstanceEntry(entry, 'browser'), browser));
}

test('mode defaults to auto', () => {
  assert.deepEqual(parseInstanceEntry('qa:https://qa.example.com'), sso('qa', 'https://qa.example.com'));
});

test('never sends admin/admin to a remote host', () => {
  for (const [entry] of cases) {
    const r = parseInstanceEntry(entry, 'auto');
    if (r.user === 'admin' && r.pass === 'admin') {
      assert.match(r.host, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/, entry);
    }
  }
});

test('invalid entries return an error', () => {
  for (const entry of ['qa', 'qa:', 'qa:https://qa.example.com:bob', ':https://qa.example.com']) {
    assert.ok('error' in parseInstanceEntry(entry, 'auto'), entry);
  }
});

test('registry: mixed local basic and remote SSO', () => {
  const reg = new InstanceRegistry({ instances: 'local:http://localhost:4502:admin:admin,qa:https://qa-author.example.com', auth: 'auto' });
  assert.deepEqual(reg.getInstanceNames(), ['local', 'qa']);
  assert.equal(reg.getDefaultName(), 'local');
  assert.deepEqual(reg.getHandler('local').config, { host: 'http://localhost:4502', user: 'admin', pass: 'admin', id: undefined, secret: undefined, auth: 'auto' });
  assert.deepEqual(reg.getHandler('qa').config, { host: 'https://qa-author.example.com', user: undefined, pass: undefined, id: undefined, secret: undefined, auth: 'browser' });
  assert.equal(reg.getHandler('local').aemConnector.config.aem.auth.username, 'admin');
  assert.deepEqual(reg.getHandler('qa').aemConnector.config.aem.auth, { browser: true });
});

test('registry: single --host mode is unchanged', () => {
  const reg = new InstanceRegistry({ host: 'https://author.example.com', user: 'u', pass: 'p', auth: 'auto' });
  assert.deepEqual(reg.getHandler().aemConnector.config.aem.auth, { username: 'u', password: 'p' });
  const sso1 = new InstanceRegistry({ host: 'https://author.example.com', auth: 'browser' });
  assert.deepEqual(sso1.getHandler().aemConnector.config.aem.auth, { browser: true });
});
