import { MCPRequestHandler } from './mcp.aem-handler.js';
import { CliParams, InstanceConfig } from '../types.js';
import { LOGGER } from '../utils/logger.js';
import { isLocalName } from '../server/app.guard.js';

const INSTANCE_FORMAT = 'expected "name:host[:port][:user:pass]", e.g. "qa:https://qa.example.com" or "local:http://localhost:4502:admin:admin"';

/**
 * Parses one --instances / AEM_INSTANCES entry: name:host[:port][:user:pass]. The host may carry a
 * protocol (http://, https://); without one, http:// is added. The password may
 * contain ":".
 *
 * Auth is decided per entry:
 * - mode "browser": browser SSO for every entry (user/pass are ignored)
 * - mode "auto", entry with user:pass: basic auth
 * - mode "auto", no user:pass, localhost/loopback host: basic auth admin/admin
 * - mode "auto", no user:pass, any other host: browser SSO. Default credentials
 *   are never sent to a remote host.
 */
export function parseInstanceEntry(
  entry: string,
  mode: CliParams['auth'] = 'auto',
): InstanceConfig | { name: string; error: string } {
  const parts = entry.split(':');
  const name = parts[0]?.trim();
  if (!name || parts.length < 2) {
    // No name to report. Never return the entry itself: it may hold a password.
    return { name: '', error: INSTANCE_FORMAT };
  }

  let host: string;
  let idx: number;
  if (/^https?$/i.test(parts[1]) && parts[2]?.startsWith('//')) {
    host = `${parts[1]}:${parts[2]}`;
    idx = 3;
  } else {
    host = `http://${parts[1]}`;
    idx = 2;
  }
  if (parts[idx] !== undefined && /^\d+$/.test(parts[idx])) {
    host += `:${parts[idx]}`;
    idx++;
  }
  if (!/^https?:\/\/[^/]+/i.test(host)) {
    return { name, error: `missing host; ${INSTANCE_FORMAT}` };
  }

  const user = parts[idx] ?? '';
  const pass = parts.slice(idx + 1).join(':');
  if ((user === '') !== (pass === '')) {
    return { name, error: `user and password must be given together; ${INSTANCE_FORMAT}` };
  }

  if (mode === 'browser') {
    return { name, host, auth: 'browser' };
  }
  if (user) {
    return { name, host, user, pass, auth: 'auto' };
  }
  if (isLocalName(host)) {
    return { name, host, user: 'admin', pass: 'admin', auth: 'auto' };
  }
  return { name, host, auth: 'browser' };
}

function splitEntries(instances: string): string[] {
  return instances.split(',').map((s) => s.trim()).filter(Boolean);
}

/** True when an entry of the list spells out user:pass (not the localhost admin/admin default). */
export function hasInlineCredentials(instances: string): boolean {
  return splitEntries(instances).some((entry) => {
    const parsed = parseInstanceEntry(entry, 'auto');
    return !('error' in parsed) && !!parsed.pass && entry.endsWith(`:${parsed.user}:${parsed.pass}`);
  });
}

function describeAuth(inst: InstanceConfig): string {
  if (inst.auth === 'browser') return 'browser SSO';
  if (inst.id && inst.secret) return 'OAuth S2S';
  return 'basic auth';
}

/**
 * Registry of named AEM instances. Each instance has its own MCPRequestHandler
 * with independent connection config (host, auth).
 *
 * Parse format: "name:host[:port][:user:pass],name2:..." (see parseInstanceEntry)
 */
export class InstanceRegistry {
  private handlers: Map<string, MCPRequestHandler> = new Map();
  private defaultInstance: string;

  constructor(cliParams: CliParams) {
    const instances = this.parseInstances(cliParams);

    for (const inst of instances) {
      const handlerParams: CliParams = {
        host: inst.host,
        user: inst.user,
        pass: inst.pass,
        id: inst.id,
        secret: inst.secret,
        auth: inst.auth,
      };
      this.handlers.set(inst.name, new MCPRequestHandler(handlerParams));
      LOGGER.log(`Registered AEM instance: "${inst.name}" → ${inst.host} (${describeAuth(inst)})`);
    }

    this.defaultInstance = instances[0].name;
    LOGGER.log(`Default instance: "${this.defaultInstance}"`);
  }

  private parseInstances(params: CliParams): InstanceConfig[] {
    if (params.instances) {
      const entries = splitEntries(params.instances);
      const instances: InstanceConfig[] = [];

      for (const [index, entry] of entries.entries()) {
        const parsed = parseInstanceEntry(entry, params.auth);
        if ('error' in parsed) {
          LOGGER.error(`Invalid instance ${parsed.name ? `"${parsed.name}"` : `#${index + 1}`}: ${parsed.error}`);
          continue;
        }
        instances.push(parsed);
      }

      if (instances.length === 0) {
        throw new Error('No valid instances parsed from --instances or AEM_INSTANCES');
      }
      return instances;
    }

    return [{
      name: 'default',
      host: params.host || 'http://localhost:4502',
      user: params.user || 'admin',
      pass: params.pass || 'admin',
      id: params.id,
      secret: params.secret,
      auth: params.auth === 'browser' ? 'browser' : 'auto',
    }];
  }

  getHandler(instanceName?: string): MCPRequestHandler {
    const name = instanceName || this.defaultInstance;
    const handler = this.handlers.get(name);
    if (!handler) {
      const available = Array.from(this.handlers.keys()).join(', ');
      throw new Error(`Unknown AEM instance: "${name}". Available: ${available}`);
    }
    return handler;
  }

  getDefaultName(): string {
    return this.defaultInstance;
  }

  getInstanceNames(): string[] {
    return Array.from(this.handlers.keys());
  }
}
