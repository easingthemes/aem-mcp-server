#!/usr/bin/env node

import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { startServer } from './index.js';
import { startStdio } from './mcp/mcp.stdio.js';
import { CliParams } from './types';
import { browserLogin, cookieHeader, deleteSession, isSessionUsable, loadSession, normalizeHost } from './aem/aem.browser-login.js';
import { PACKAGE_VERSION } from './utils/version.js';
import { hasInlineCredentials } from './mcp/mcp.instances.js';
import { resolveAuth, resolveInstances } from './utils/env.js';

const argv = yargs(hideBin(process.argv)).options({
  host: { type: 'string', default: 'http://localhost:4502', alias: 'H' },
  user: { type: 'string', default: 'admin', alias: 'u' },
  pass: { type: 'string', default: 'admin', alias: 'p' },
  id: { type: 'string', default: '', alias: 'i', describe: 'clientId' },
  secret: { type: 'string', default: '', alias: 's', describe: 'clientSecret' },
  auth: {
    type: 'string',
    // No yargs default: an explicit --auth must win over AEM_AUTH
    defaultDescription: '"auto"',
    alias: 'a',
    describe: 'Auth mode, or set AEM_AUTH. auto: per instance: basic with user/pass (or OAuth S2S with id/secret); an --instances entry without user:pass uses admin/admin on localhost and browser SSO on any other host. browser: browser SSO for every instance',
    choices: ['auto', 'browser'] as const,
  },
  login: { type: 'boolean', default: false, describe: 'Sign in to --host in a browser window, save the session, then exit' },
  logout: { type: 'boolean', default: false, describe: 'Delete the saved browser session for --host, then exit' },
  'session-cookie': {
    type: 'boolean',
    default: false,
    describe: 'Print the Cookie header value of the saved browser session for --host (for scripts), then exit. Exit code 1 if there is no valid session',
  },
  mcpPort: { type: 'number', default: 8502, alias: 'm' },
  mcpHost: {
    type: 'string',
    describe: 'Address to listen on. Default: 127.0.0.1, or all interfaces when MCP_USERNAME and MCP_PASSWORD are set',
  },
  transport: {
    type: 'string',
    default: 'http' as const,
    alias: 't',
    describe: 'Transport mode: http (default) or stdio',
    choices: ['http', 'stdio'] as const,
  },
  instances: {
    type: 'string',
    default: '',
    alias: 'I',
    describe: 'Named AEM instances, "name:host[:port][:user:pass]" comma-separated, e.g. "local:http://localhost:4502:admin:admin,qa:https://qa.example.com". Command line arguments are visible to other local users: to pass passwords, set the AEM_INSTANCES environment variable (same format) instead. --instances wins over AEM_INSTANCES',
  },
})
  .version(PACKAGE_VERSION)
  .help()
  .alias('h', 'help')
  .parseSync();

if (argv.help) {
  process.exit(0);
}

const { host, user, pass, mcpPort, mcpHost, id, secret, transport, login, logout, sessionCookie } = argv;

let auth: 'auto' | 'browser';
try {
  auth = resolveAuth(argv.auth);
} catch (error: any) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
const instances = resolveInstances(argv.instances);
const params: CliParams = { host, user, pass, mcpPort, mcpHost, id, secret, instances, auth };

if (sessionCookie) {
  const session = await loadSession(host);
  if (!isSessionUsable(session)) {
    process.stderr.write(`No valid session for ${host}. Sign in first: aem-mcp -H ${host} --login\n`);
    process.exit(1);
  }
  process.stdout.write(`${cookieHeader(session!, `${normalizeHost(host)}/`)}\n`);
  process.exit(0);
} else if (logout) {
  const removed = await deleteSession(host);
  process.stderr.write(removed ? `Signed out: removed saved session for ${host}\n` : `No saved session for ${host}\n`);
  process.exit(0);
} else if (login) {
  try {
    await browserLogin(host);
    process.stderr.write(`Signed in to ${host}\n`);
    process.exit(0);
  } catch (error: any) {
    process.stderr.write(`Login failed: ${error.message}\n`);
    process.exit(1);
  }
} else {
  if (hasInlineCredentials(argv.instances)) {
    process.stderr.write('Warning: credentials in --instances are visible to other local users (ps); prefer the AEM_INSTANCES environment variable\n');
  }
  if (transport === 'stdio') {
    startStdio(params);
  } else {
    startServer(params);
  }
}
