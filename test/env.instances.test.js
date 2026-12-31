import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { readEnv, resolveAuth, resolveInstances } from '../dist/utils/env.js';
import { hasInlineCredentials } from '../dist/mcp/mcp.instances.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const FROM_ENV = 'one:http://localhost:4502:bob:s3cr3t,two:http://localhost:4503:bob:s3cr3t';
const FROM_FLAG = 'red:http://localhost:4502:eve:hunter2,blue:http://localhost:4503:eve:hunter2';
const UNSET = [undefined, '', '  \t\n', '$(AEM_INSTANCES)', '${user_config.aem_instances}', ' ${AEM_INSTANCES:-} '];

test('unset, blank and unexpanded values count as not set', () => {
  for (const value of UNSET) {
    assert.equal(readEnv('X', { X: value }), undefined, String(value));
    assert.equal(resolveInstances('', { AEM_INSTANCES: value }), '', String(value));
    assert.equal(resolveAuth(undefined, { AEM_AUTH: value }), 'auto', String(value));
  }
});

test('a password with $ or braces is not a placeholder', () => {
  const value = 'qa:https://qa.example.com:bob:$(x)${y}';
  assert.equal(resolveInstances('', { AEM_INSTANCES: value }), value);
});

test('precedence: flag, then env', () => {
  assert.equal(resolveInstances('', { AEM_INSTANCES: FROM_ENV }), FROM_ENV);
  assert.equal(resolveInstances(FROM_FLAG, { AEM_INSTANCES: FROM_ENV }), FROM_FLAG);
  assert.equal(resolveAuth(undefined, { AEM_AUTH: 'browser' }), 'browser');
  assert.equal(resolveAuth('auto', { AEM_AUTH: 'browser' }), 'auto');
});

test('hasInlineCredentials', () => {
  assert.equal(hasInlineCredentials(FROM_FLAG), true);
  assert.equal(hasInlineCredentials('local:http://localhost:4502:admin:admin'), true);
  assert.equal(hasInlineCredentials('local:http://localhost:4502,qa:https://qa.example.com'), false);
  assert.equal(hasInlineCredentials(''), false);
});

/** Starts the CLI over stdio; resolves with the initialize reply (or exit code), stderr and argv. */
async function run(args, extraEnv) {
  const env = { ...process.env, ...extraEnv };
  delete env.MCP_LOGGER;
  for (const name of ['AEM_INSTANCES', 'AEM_AUTH']) if (!(name in extraEnv)) delete env[name];
  const child = spawn(process.execPath, [cli, '-t', 'stdio', ...args], { cwd: tmpdir(), env });
  let out = '';
  let stderr = '';
  let cmdline = '';
  child.stdin.on('error', () => {});
  child.stderr.on('data', (d) => { stderr += d; });
  const closed = new Promise((resolve) => child.on('close', resolve));
  const reply = new Promise((resolve) => child.stdout.on('data', (d) => {
    out += d;
    const line = out.split('\n').slice(0, -1).find((l) => l.includes('"id":1'));
    if (line) resolve(JSON.parse(line).result);
  }));
  child.stdin.write(JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
  }) + '\n');
  const timer = setTimeout(() => child.kill(), 10000);
  const result = await Promise.race([reply, closed]);
  if (process.platform === 'linux' && typeof result === 'object' && result) {
    cmdline = readFileSync(`/proc/${child.pid}/cmdline`, 'utf8');
  }
  clearTimeout(timer);
  child.kill();
  await closed;
  return { instructions: result?.instructions, code: result, out, stderr, cmdline };
}

test('cli: AEM_INSTANCES alone configures the server, nothing leaks', async () => {
  const r = await run([], { AEM_INSTANCES: FROM_ENV });
  assert.match(r.instructions, /2 instances: one, two\./);
  assert.equal(r.stderr, '');
  assert.doesNotMatch(r.out + r.cmdline, /s3cr3t/);
});

test('cli: -I wins over AEM_INSTANCES and warns once without the password', async () => {
  const r = await run(['-I', FROM_FLAG], { AEM_INSTANCES: FROM_ENV });
  assert.match(r.instructions, /2 instances: red, blue\./);
  assert.equal(r.stderr.match(/Warning: credentials in --instances/g)?.length, 1);
  assert.doesNotMatch(r.stderr, /hunter2|s3cr3t/);
});

test('cli: placeholders fall back to the single default instance', async () => {
  for (const value of ['', '$(AEM_INSTANCES)', '${user_config.aem_instances}']) {
    const r = await run([], { AEM_INSTANCES: value });
    assert.match(r.instructions, /This is an AEM MCP server/, value);
    assert.equal(r.stderr, '');
  }
});

test('cli: invalid entries fail the same from env and -I, without the password', async () => {
  // no name; user without password; a password cut by a comma
  const bad = ':https://qa.example.com:bob:s3cr3t,qa:https://qa.example.com:s3cr3t,s3cr3t';
  const strip = (s) => s.replace(/\u001b\]8;;.*?\u0007/g, '');
  const viaEnv = await run([], { AEM_INSTANCES: bad });
  const viaFlag = await run(['-I', bad], {});
  assert.equal(viaEnv.code, 1);
  assert.equal(viaFlag.code, 1);
  assert.equal(strip(viaEnv.stderr), strip(viaFlag.stderr));
  assert.match(viaEnv.stderr, /Invalid instance #1: /);
  assert.match(viaEnv.stderr, /Invalid instance "qa": user and password/);
  assert.match(viaEnv.stderr, /Invalid instance #3: /);
  assert.doesNotMatch(viaEnv.stderr, /s3cr3t/);
});

test('cli: invalid AEM_AUTH fails without printing the value', async () => {
  const r = await run([], { AEM_AUTH: 'oops' });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Invalid AEM_AUTH/);
  assert.doesNotMatch(r.stderr, /oops/);
});
