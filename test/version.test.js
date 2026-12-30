import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { PACKAGE_VERSION } from '../dist/utils/version.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
// Run from another folder without npm's env, as npx does
const env = { ...process.env };
delete env.npm_package_version;
delete env.MCP_LOGGER;

test('PACKAGE_VERSION matches package.json', () => {
  assert.equal(PACKAGE_VERSION, pkg.version);
});

test('--version prints the package.json version', () => {
  const out = execFileSync(process.execPath, [cli, '--version'], { cwd: tmpdir(), env, encoding: 'utf8' });
  assert.equal(out.trim(), pkg.version);
});

test('MCP initialize reports the package.json version', async () => {
  const child = spawn(process.execPath, [cli, '-t', 'stdio'], { cwd: tmpdir(), env, stdio: ['pipe', 'pipe', 'ignore'] });
  try {
    const reply = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('no initialize reply')), 10000);
      child.stdout.on('data', (d) => {
        buf += d;
        const line = buf.split('\n').find((l) => l.includes('"id":1'));
        if (line) { clearTimeout(timer); resolve(JSON.parse(line)); }
      });
      child.stdin.write(JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
      }) + '\n');
    });
    assert.deepEqual(reply.result.serverInfo, { name: 'aem-mcp-server', version: pkg.version });
  } finally {
    child.kill();
  }
});
