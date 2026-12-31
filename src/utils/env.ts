import { CliParams } from '../types.js';

/**
 * Reads a setting from the environment. Returns undefined when it is "not set":
 * unset, empty or whitespace, or a placeholder the caller failed to expand
 * (an Azure DevOps macro "$(NAME)" or a "${...}" reference).
 */
export function readEnv(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env[name]?.trim();
  if (!value || /^\$(\(.*\)|\{.*\})$/s.test(value)) return undefined;
  return value;
}

/** Instance list: --instances, then AEM_INSTANCES, then '' (single --host mode). */
export function resolveInstances(cliValue?: string, env: NodeJS.ProcessEnv = process.env): string {
  return cliValue?.trim() || readEnv('AEM_INSTANCES', env) || '';
}

/** Auth mode: --auth, then AEM_AUTH, then 'auto'. The error never prints the value. */
export function resolveAuth(cliValue?: CliParams['auth'], env: NodeJS.ProcessEnv = process.env): 'auto' | 'browser' {
  const value = cliValue ?? readEnv('AEM_AUTH', env) ?? 'auto';
  if (value !== 'auto' && value !== 'browser') {
    throw new Error('Invalid AEM_AUTH: expected "auto" or "browser"');
  }
  return value;
}
