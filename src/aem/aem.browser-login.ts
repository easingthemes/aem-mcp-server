import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { LOGGER } from '../utils/logger.js';

/**
 * Browser-based SSO login for AEM (AMS / on-prem with SAML or IMS, and AEMaaCS).
 *
 * Opens a real browser window on the AEM login page. The user signs in with their
 * normal SSO. Once AEM sets its `login-token` cookie, the cookies for the AEM host
 * are saved to a per-user session file and sent on every API request, so the MCP
 * server acts as that user, with that user's AEM permissions.
 *
 * The browser profile is persistent, so the identity provider can remember the user
 * and a re-login after session expiry is often a single click.
 */

export type StoredCookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number; // seconds since epoch, -1 for session cookies
};

export type AEMSession = {
  host: string;
  cookies: StoredCookie[];
  savedAt: number;
};

export const LOGIN_TOKEN_COOKIE = 'login-token';

/**
 * Builds the session saved to disk from browser cookies. The saved format is a
 * supported interface (other tools read it, see README): keep the fields stable.
 */
export function toSession(host: string, cookies: Array<Record<string, any>>, now = Date.now()): AEMSession {
  return {
    host: normalizeHost(host),
    cookies: cookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path,
      expires: c.expires,
    })),
    savedAt: now,
  };
}

const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

export function getBaseDir(): string {
  return process.env.AEM_MCP_HOME || join(homedir(), '.aem-mcp');
}

export function normalizeHost(host: string): string {
  return host.replace(/\/+$/, '');
}

export function sessionFilePath(host: string): string {
  const key = createHash('sha256').update(normalizeHost(host)).digest('hex').slice(0, 16);
  return join(getBaseDir(), 'sessions', `${key}.json`);
}

function profileDir(): string {
  return join(getBaseDir(), 'browser-profile');
}

export async function loadSession(host: string): Promise<AEMSession | null> {
  try {
    const raw = await fs.readFile(sessionFilePath(host), 'utf8');
    const session = JSON.parse(raw) as AEMSession;
    if (normalizeHost(session.host) !== normalizeHost(host) || !Array.isArray(session.cookies)) {
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export async function saveSession(session: AEMSession): Promise<void> {
  session = { ...session, host: normalizeHost(session.host) };
  const file = sessionFilePath(session.host);
  await fs.mkdir(join(getBaseDir(), 'sessions'), { recursive: true, mode: 0o700 });
  await fs.writeFile(file, JSON.stringify(session), { mode: 0o600 });
  // writeFile keeps the mode of an existing file: enforce it
  await fs.chmod(file, 0o600);
}

export async function deleteSession(host: string): Promise<boolean> {
  try {
    await fs.unlink(sessionFilePath(host));
    return true;
  } catch {
    return false;
  }
}

/** True when the session has a login-token that has not expired yet. */
export function isSessionUsable(session: AEMSession | null, now = Date.now()): boolean {
  if (!session) return false;
  const token = session.cookies.find((c) => c.name === LOGIN_TOKEN_COOKIE);
  if (!token || !token.value) return false;
  return token.expires <= 0 || token.expires * 1000 > now + 30_000;
}

/** Builds a Cookie header value with the cookies that apply to the given URL. */
export function cookieHeader(session: AEMSession, url: string, now = Date.now()): string {
  const { hostname, pathname } = new URL(url);
  return session.cookies
    .filter((c) => c.expires <= 0 || c.expires * 1000 > now)
    .filter((c) => {
      const domain = c.domain.replace(/^\./, '').toLowerCase();
      const host = hostname.toLowerCase();
      return host === domain || host.endsWith(`.${domain}`);
    })
    .filter((c) => pathname.startsWith(c.path || '/'))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

/**
 * True when a response shows the session is gone: AEM sent us to its login page,
 * or a redirect left the AEM host (for example to the SAML identity provider).
 */
export function looksLikeLoginRedirect(host: string, response: { status: number; url?: string }): boolean {
  if (response.status === 401) return true;
  if (!response.url) return false;
  try {
    const finalUrl = new URL(response.url);
    const aemUrl = new URL(host);
    if (finalUrl.host !== aemUrl.host) return true;
    return /\/libs\/granite\/core\/content\/login\.html|\/system\/sling\/login|\/saml_login|\/j_security_check/.test(finalUrl.pathname);
  } catch {
    return false;
  }
}

type BrowserChannel = 'chrome' | 'msedge' | undefined;

async function loadPlaywright(): Promise<any> {
  try {
    const mod: any = await import('playwright-core');
    return mod.chromium ? mod : mod.default;
  } catch {
    throw new Error(
      'Browser login needs the "playwright-core" package. Install it with: npm install -g playwright-core ' +
      '(it is an optional dependency of aem-mcp-server).'
    );
  }
}

async function launchContext(chromium: any): Promise<any> {
  const options = { headless: false, viewport: null as null };
  const executablePath = process.env.AEM_MCP_BROWSER;
  if (executablePath) {
    return chromium.launchPersistentContext(profileDir(), { ...options, executablePath });
  }
  const channels: BrowserChannel[] = ['chrome', 'msedge', undefined];
  let lastError: any;
  for (const channel of channels) {
    try {
      return await chromium.launchPersistentContext(profileDir(), channel ? { ...options, channel } : options);
    } catch (error: any) {
      lastError = error;
    }
  }
  throw new Error(
    `Could not start a browser for AEM login. Install Google Chrome or Microsoft Edge, ` +
    `or set AEM_MCP_BROWSER to a Chromium-based browser executable. Last error: ${lastError?.message || lastError}`
  );
}

async function isAuthenticated(host: string, cookie: string): Promise<boolean> {
  try {
    const res = await fetch(`${normalizeHost(host)}/libs/granite/security/currentuser.json`, {
      headers: { Cookie: cookie, Accept: 'application/json' },
      redirect: 'manual',
    });
    if (!res.ok) return false;
    const data: any = await res.json();
    return Boolean(data?.authorizableId) && data.authorizableId !== 'anonymous';
  } catch {
    return false;
  }
}

// One browser login at a time: every instance shares the same browser profile.
let loginQueue: Promise<unknown> = Promise.resolve();

/**
 * Opens a browser window on the AEM host and waits until the user has signed in.
 * Resolves with the saved session.
 */
export function browserLogin(host: string, timeoutMs = DEFAULT_LOGIN_TIMEOUT_MS): Promise<AEMSession> {
  const run = loginQueue.then(() => doBrowserLogin(host, timeoutMs));
  loginQueue = run.catch(() => undefined);
  return run;
}

async function doBrowserLogin(host: string, timeoutMs: number): Promise<AEMSession> {
  const base = normalizeHost(host);
  const { chromium } = await loadPlaywright();
  await fs.mkdir(getBaseDir(), { recursive: true, mode: 0o700 });
  LOGGER.warn(`Opening a browser window to sign in to ${base}. Please complete the SSO login there.`);
  const context = await launchContext(chromium);
  try {
    const page = context.pages()[0] || await context.newPage();
    await page.goto(`${base}/aem/start.html`).catch(() => undefined);

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (context.pages().length === 0) {
        throw new Error('The login browser window was closed before sign-in finished.');
      }
      const session = toSession(base, await context.cookies(base));
      if (isSessionUsable(session) && await isAuthenticated(base, cookieHeader(session, `${base}/`))) {
        await saveSession(session);
        LOGGER.warn(`Signed in to ${base}. Session saved.`);
        return session;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    throw new Error(`AEM login was not completed within ${Math.round(timeoutMs / 1000)} seconds.`);
  } finally {
    await context.close().catch(() => undefined);
  }
}
