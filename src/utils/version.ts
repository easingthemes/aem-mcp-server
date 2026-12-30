import { readFileSync } from 'node:fs';

/**
 * The package version, read from package.json at runtime so it always matches
 * the published release (semantic-release bumps package.json, not the source).
 * Works from both src/utils and dist/utils: package.json is two levels up.
 */
export function readPackageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    if (typeof pkg.version === 'string' && pkg.version) return pkg.version;
  } catch {
    // fall through
  }
  return process.env.npm_package_version || '0.0.0';
}

export const PACKAGE_VERSION = readPackageVersion();
