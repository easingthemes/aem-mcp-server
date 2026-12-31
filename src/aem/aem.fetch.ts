import { getAccessToken } from './aem.auth.js';
import { LOGGER } from '../utils/logger.js';
import { htmlToText } from '../utils/html.js';
import {
  AEMSession,
  browserLogin,
  cookieHeader,
  isSessionUsable,
  LOGIN_TOKEN_COOKIE,
  loadSession,
  looksLikeLoginRedirect,
} from './aem.browser-login.js';
import { AEM_ERROR_CODES, createAEMError } from './aem.errors.js';

export type AEMBasicAuth = {
  username: string;
  password: string;
  clientId?: undefined;
  clientSecret?: undefined;
  accessToken?: undefined;
  refreshToken?: undefined;
  redirectUri?: undefined;
  browser?: undefined;
};

export type AEMOAuthServerToServer = {
  username?: undefined;
  password?: undefined;
  clientId: string;
  clientSecret: string;
  scope?: string | string[];
  accessToken?: undefined;
  refreshToken?: undefined;
  redirectUri?: undefined;
  browser?: undefined;
};

/** Per-user SSO: the user signs in in a browser window, the AEM session cookie is reused. */
export type AEMBrowserAuth = {
  browser: true;
  username?: undefined;
  password?: undefined;
  clientId?: undefined;
  clientSecret?: undefined;
  accessToken?: undefined;
  refreshToken?: undefined;
  redirectUri?: undefined;
};

export type AEMAuth = AEMBasicAuth | AEMOAuthServerToServer | AEMBrowserAuth;

/** How long a tool call waits for a browser login before it returns and asks to retry. */
const LOGIN_WAIT_MS = parseInt(process.env.AEM_MCP_LOGIN_WAIT_MS || '45000');
/** AEM CSRF tokens live 10 minutes; refresh well before that. */
const CSRF_TTL_MS = 4 * 60 * 1000;
const LOGIN_PAGE = /\/libs\/granite\/core\/content\/login\.html/;

const loginTokenOf = (session: AEMSession) =>
  session.cookies.find((c) => c.name === LOGIN_TOKEN_COOKIE)?.value || null;

const decodeHtml = htmlToText;

export type SlingHtmlResponse = {
  format: 'sling-html';
  status: number;
  message?: string;
  path?: string;
  location?: string;
  parentLocation?: string;
  changeLog?: string;
};

/**
 * Parses Sling's HTML status page (HtmlResponse): <div id="Status">200</div>,
 * <div id="Message">, <div id="Path">, ... Returns null when the page has no Status.
 */
export function parseSlingHtmlResponse(html: string): SlingHtmlResponse | null {
  const field = (id: string) => {
    const m = html.match(new RegExp(`<div[^>]*id=["']${id}["'][^>]*>([\\s\\S]*?)</div>`, 'i'));
    return m ? decodeHtml(m[1]) : undefined;
  };
  const statusText = field('Status');
  const status = statusText ? parseInt(statusText, 10) : NaN;
  if (!Number.isFinite(status)) return null;
  const out: SlingHtmlResponse = { format: 'sling-html', status };
  const message = field('Message');
  const path = field('Path');
  const location = field('Location');
  const parentLocation = field('ParentLocation');
  const changeLog = field('ChangeLog');
  if (message) out.message = message;
  if (path) out.path = path;
  if (location) out.location = location;
  if (parentLocation) out.parentLocation = parentLocation;
  if (changeLog) out.changeLog = changeLog;
  return out;
}

const isWrite = (options: RequestInit) => {
  const method = (options.method || 'GET').toUpperCase();
  return method !== 'GET' && method !== 'HEAD';
};

export type AEMFetchConfig = {
  host: string;
  auth: AEMAuth;
  timeout?: number;
}

type FetchInstance = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

export class AEMFetch {
  private fetch: FetchInstance | null;
  private readonly config: AEMFetchConfig;
  private token: string;
  private tokenExpiry: number;
  private session: AEMSession | null = null;
  private pendingLogin: Promise<AEMSession> | null = null;
  private csrf: { token: string; expiry: number } | null = null;
  /** login-token AEM no longer accepts: never reuse it from the session file */
  private rejectedLoginToken: string | null = null;

  constructor(config: AEMFetchConfig) {
    this.config = config;
    this.fetch = null;
    this.token = '';
    this.tokenExpiry = 0;
  }

  private isBrowserAuth(): boolean {
    return Boolean(this.config.auth.browser);
  }

  /**
   * Initializes the fetch instance with authentication token.
   * Must be called before making requests.
   */
  async init() {
    if (this.isBrowserAuth()) {
      // Do not open a browser at startup: the first request signs in when needed.
      this.session = await loadSession(this.config.host);
    } else {
      this.token = await this.getAuthToken(this.config.auth);
    }
    this.fetch = this.getFetchInstance();
  }

  /**
   * Browser auth: makes sure a usable AEM session exists. Reuses a session saved by
   * another process, otherwise opens the browser login. If the user needs longer than
   * LOGIN_WAIT_MS, the call fails with a "retry" message while the login keeps going.
   */
  private async ensureSession(): Promise<AEMSession> {
    if (this.session && isSessionUsable(this.session)) {
      return this.session;
    }
    if (!this.pendingLogin) {
      const fromDisk = await loadSession(this.config.host);
      if (fromDisk && isSessionUsable(fromDisk) && loginTokenOf(fromDisk) !== this.rejectedLoginToken) {
        this.session = fromDisk;
        return fromDisk;
      }
      this.csrf = null;
      this.pendingLogin = browserLogin(this.config.host)
        .then((session) => {
          this.session = session;
          return session;
        })
        .finally(() => {
          this.pendingLogin = null;
        });
      // Avoid an unhandled rejection when nobody is waiting any more
      this.pendingLogin.catch(() => undefined);
    }
    let timer: NodeJS.Timeout | undefined;
    const waitLimit = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), LOGIN_WAIT_MS);
    });
    try {
      const session = await Promise.race([this.pendingLogin, waitLimit]);
      if (!session) {
        throw createAEMError(
          AEM_ERROR_CODES.AUTHENTICATION_FAILED,
          `Sign-in to AEM (${this.config.host}) is needed. A browser window is open: ` +
          `please complete the SSO login there, then retry this request.`,
          undefined,
          // Not retried by safeExecute: the user has to act first
          false,
        );
      }
      return session;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async getCsrfToken(session: AEMSession): Promise<string> {
    if (this.csrf && Date.now() < this.csrf.expiry) {
      return this.csrf.token;
    }
    const url = this.buildUrlWithParams('/libs/granite/csrf/token.json');
    try {
      const res = await fetch(url, {
        headers: { Cookie: cookieHeader(session, url), Accept: 'application/json' },
        redirect: 'manual',
      });
      if (res.ok) {
        const data: any = await res.json();
        if (data?.token) {
          this.csrf = { token: data.token, expiry: Date.now() + CSRF_TTL_MS };
          return data.token;
        }
      }
    } catch (error: any) {
      LOGGER.warn(`Could not get AEM CSRF token: ${error.message}`);
    }
    return '';
  }

  /** True when the response means the credentials or session must be renewed. */
  private needsReauth(url: string, response: Response): boolean {
    if (!this.isBrowserAuth()) {
      return response.status === 401;
    }
    if (LOGIN_PAGE.test(new URL(url).pathname)) {
      return false;
    }
    return looksLikeLoginRedirect(this.config.host, response);
  }

  /** Sends a request; renews auth once on 401 / login redirect, and the CSRF token once on 403. */
  private async send(url: string, options: RequestInit): Promise<Response> {
    let response = await this.fetch!(url, options);
    if (this.needsReauth(url, response)) {
      LOGGER.warn(`AEM request to ${url} was not authenticated (${response.status}). Renewing authentication...`);
      await this.refreshAuthToken();
      response = await this.fetch!(url, options);
    } else if (this.isBrowserAuth() && response.status === 403 && isWrite(options)) {
      this.csrf = null;
      response = await this.fetch!(url, options);
    }
    return response;
  }

  /**
   * Returns a fetch instance with proper headers for AEM authentication.
   */
  private getFetchInstance(): FetchInstance {
    return async (input: RequestInfo, init: RequestInit = {}): Promise<Response> => {
      // Work with existing headers - create new Headers object to avoid mutating the original
      const headers = init.headers instanceof Headers 
        ? new Headers(init.headers) 
        : new Headers(init.headers || {});
      
      // Always set auth (required for all requests)
      // Cookie session for browser SSO, Bearer for OAuth server-to-server, Basic for username/password
      const isOAuth = this.config.auth.clientId && !this.config.auth.username;
      if (this.isBrowserAuth()) {
        const session = await this.ensureSession();
        const url = typeof input === 'string' ? input : input.url;
        headers.set('Cookie', cookieHeader(session, url));
        if (isWrite(init) && !headers.has('CSRF-Token')) {
          const csrfToken = await this.getCsrfToken(session);
          if (csrfToken) headers.set('CSRF-Token', csrfToken);
        }
      } else if (isOAuth) {
        headers.set('Authorization', `Bearer ${this.token}`);
      } else {
        headers.set('Authorization', `Basic ${this.token}`);
      }
      
      // Only set default Accept header if not already set
      if (!headers.has('Accept')) {
        headers.set('Accept', 'application/json');
      }
      
      // Only set default Content-Type if not already set (form data will set it in post())
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      
      // Create new options object with our headers, preserving other init properties
      const { headers: _, ...initWithoutHeaders } = init;
      return fetch(input, { ...initWithoutHeaders, headers });
    }
  }

  async getAuthToken(config: AEMAuth): Promise<string> {
    // Browser SSO uses the session cookie, not a token
    if (config.browser) {
      return '';
    }

    // OAuth Server-to-Server (client credentials)
    if (config.clientId && config.clientSecret) {
      const now = Date.now();
      if (this.token && now < this.tokenExpiry) {
        return this.token;
      }
      const token = await getAccessToken(config.clientId, config.clientSecret, config.scope);
      this.token = token.access_token;
      this.tokenExpiry = now + (token.expires_in - 60) * 1000;
      return this.token;
    }
    
    // Basic Authentication (username/password)
    if (config.username && config.password) {
      return Buffer.from(`${config.username}:${config.password}`).toString('base64');
    }
    
    throw new Error('No authentication credentials provided');
  }

  async refreshAuthToken() {
    if (this.isBrowserAuth()) {
      if (this.session) this.rejectedLoginToken = loginTokenOf(this.session);
      this.session = null;
      this.csrf = null;
      await this.ensureSession();
      return;
    }
    this.token = ''; // Reset token to force refresh
    this.tokenExpiry = 0; // Reset expiry
    this.token = await this.getAuthToken(this.config.auth);
  }
  /**
   * Returns timeout options for fetch requests, including AbortController and timeoutId.
   * @param requestTimeout Optional timeout in ms (overrides config.timeout)
   */
  private getTimeoutOptions(requestTimeout?: number) {
    let controller: AbortController | undefined;
    let timeoutId: NodeJS.Timeout | undefined;
    let signal: AbortSignal | undefined;
    const timeout = requestTimeout || this.config.timeout;
    if (timeout) {
      controller = new AbortController();
      signal = controller.signal;
      timeoutId = setTimeout(() => controller!.abort(), timeout);
    }
    return {
      signal,
      timeoutId,
    };
  }

  /**
   * Builds a URL with query parameters.
   * @param url Relative URL string
   * @param params Optional key-value pairs to append as query params
   * @returns Absolute URL string with query parameters
   */
  private buildUrlWithParams(url: string, params?: Record<string, any>): string {
    const baseUrl = this.config.host.endsWith('/') ? this.config.host.slice(0, -1) : this.config.host;
    const relUrl = url.startsWith('/') ? url : `/${url}`;
    const absUrl = `${baseUrl}${relUrl}`;
    if (!params || Object.keys(params).length === 0) return absUrl;
    const urlObj = new URL(absUrl);
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null) urlObj.searchParams.append(k, String(v));
    });
    return urlObj.toString();
  }

  /**
   * Internal request method with timeout and error handling.
   * If a 401 Unauthorized is received, refreshes the auth token and retries once.
   * @param url Absolute URL string
   * @param options Fetch options
   * @param timeout Optional timeout in ms
   * @param isHtml Optional flag to indicate if response is HTML
   * @param onResponse Optional callback to read the headers of a successful response
   * @returns Parsed JSON response
   */
  private async request(url: string, options: RequestInit = {}, timeout?: number, isHtml?: boolean, onResponse?: (response: Response) => void): Promise<any> {
    if (!this.fetch) {
      throw new Error('AEMFetch not initialized. Call await init(config) before making requests.');
    }
    const { timeoutId, signal } = this.getTimeoutOptions(timeout);
    if (timeout) {
      options.signal = signal;
    }
    // Explicitly set redirect to follow (default behavior, but making it explicit)
    options.redirect = options.redirect || 'follow';
    let response: Response;
    try {
      response = await this.send(url, options);
      // Handle redirect status codes (300-399) - fetch should follow automatically, but log if it doesn't
      if (response.status >= 300 && response.status < 400 && !response.ok) {
        const location = response.headers.get('Location');
        if (location) {
          LOGGER.warn(`Redirect detected (${response.status}) from ${url} to ${location}`);
          // Follow the redirect manually if fetch didn't
          const redirectUrl = location.startsWith('http') ? location : `${this.config.host}${location}`;
          response = await this.fetch(redirectUrl, { ...options, redirect: 'follow' });
        }
      }
      if (!response.ok) {
        // Try to get error message from response body
        // Clone response before reading to avoid consuming the stream
        const clonedResponse = response.clone();
        let errorMessage = `AEM ${options.method || 'GET'} failed: ${response.status}`;
        let errorText: string | null = null;
        try {
          errorText = await clonedResponse.text();
          if (errorText && errorText.trim().length > 0) {
            try {
              const errorJson = JSON.parse(errorText);
              errorMessage = `AEM ${options.method || 'GET'} failed: ${response.status} - ${JSON.stringify(errorJson)}`;
            } catch {
              errorMessage = `AEM ${options.method || 'GET'} failed: ${response.status} - ${errorText}`;
            }
          }
        } catch (readError) {
          // If we can't read error, use default message
        }
        const error: any = new Error(errorMessage);
        error.status = response.status;
        error.response = { status: response.status, data: errorText || null };
        throw error;
      }
      onResponse?.(response);
      
      // Empty responses (204, or an explicit Content-Length of 0). Other bodies are
      // read below: a missing Content-Length (chunked) does not mean an empty body.
      if (response.status === 204 || response.headers.get('content-length') === '0') {
        return isHtml ? '' : {};
      }

      if (isHtml) {
        return response.text();
      }
      
      // Check if response has content before parsing JSON
      const text = await response.text();
      if (!text || text.trim().length === 0) {
        return {};
      }
      
      // Try to parse as JSON, but handle non-JSON responses gracefully
      try {
        return JSON.parse(text);
      } catch (parseError: any) {
        // If it's not JSON and we expected JSON, log a warning but return the text
        // This handles cases where AEM returns HTML error pages
        if (options.method === 'DELETE') {
          // For DELETE, if we can't parse JSON, assume success if status is 2xx
          if (response.status >= 200 && response.status < 300) {
            LOGGER.warn(`DELETE response was not JSON, but status ${response.status} indicates success`);
            return { success: true, status: response.status };
          }
        }
        // Sling servlets (replication, wcmcommand, POST servlet) often answer with an
        // HTML status page. Read its Status/Message instead of failing on JSON.
        const sling = parseSlingHtmlResponse(text);
        if (sling) {
          if (sling.status >= 200 && sling.status < 300) {
            return sling;
          }
          const error: any = new Error(`AEM ${options.method || 'GET'} failed: ${sling.status} - ${sling.message || ''}`);
          error.status = sling.status;
          error.response = { status: sling.status, data: text };
          throw error;
        }
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('json')) {
          const error: any = new Error(`AEM sent invalid JSON (HTTP ${response.status}): ${parseError.message}. Response starts with: ${text.substring(0, 200)}`);
          error.status = response.status;
          throw error;
        }
        // A 2xx with an HTML or text body is a success: return a short summary
        return { status: response.status, contentType, text: text.length > 500 ? `${text.substring(0, 500)}...` : text };
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  /**
   * Performs a GET request with optional query parameters and timeout.
   * @param url Absolute URL string
   * @param params Optional query parameters
   * @param options Fetch options
   * @param timeout Optional timeout in ms
   * @param isHtml Optional flag to indicate if response is HTML
   * @returns Parsed JSON response
   */
  async get(url: string, params?: Record<string, any>, options: RequestInit = {}, timeout?: number, isHtml?: boolean): Promise<any> {
    const fullUrl = this.buildUrlWithParams(url, params);
    return this.request(fullUrl, options, timeout, isHtml);
  }

  /** GET that also returns the ETag, needed as If-Match for a later change of the resource. */
  async getWithETag(url: string, params?: Record<string, any>): Promise<{ data: any; etag: string }> {
    let etag = '';
    const data = await this.request(this.buildUrlWithParams(url, params), {}, undefined, false, (response) => {
      etag = response.headers.get('etag') || '';
    });
    return { data, etag };
  }

  /**
   * Performs a POST request with JSON or form data and optional timeout.
   * @param url Absolute URL string
   * @param data Request body (object or URLSearchParams)
   * @param options Fetch options
   * @param timeout Optional timeout in ms
   * @returns Parsed JSON response
   */
  async post(url: string, data: any, options: RequestInit = {}, timeout?: number, isHtml?: boolean): Promise<any> {
    let body: BodyInit;
    // Start with headers from options - handle both Headers object and plain object
    const headers = options.headers instanceof Headers
      ? new Headers(options.headers)
      : new Headers(options.headers || {});
    
    if (data instanceof URLSearchParams) {
      body = data;
      // Set Content-Type for form data - this must be set explicitly
      headers.set('Content-Type', 'application/x-www-form-urlencoded');
    } else {
      body = JSON.stringify(data);
      // Only set JSON Content-Type if not already set
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
    }
    
    const fullUrl = this.buildUrlWithParams(url);
    // Remove headers from options to avoid conflicts, then set our merged headers
    const { headers: _, ...optionsWithoutHeaders } = options;
    return this.request(fullUrl, { ...optionsWithoutHeaders, method: 'POST', body, headers }, timeout, isHtml);
  }

  /**
   * Performs a DELETE request with optional timeout.
   * @param url Absolute URL string
   * @param options Fetch options
   * @param timeout Optional timeout in ms
   * @returns Parsed JSON response
   */
  async delete(url: string, options: RequestInit = {}, timeout?: number): Promise<any> {
    const fullUrl = this.buildUrlWithParams(url);
    return this.request(fullUrl, { ...options, method: 'DELETE' }, timeout);
  }

  /**
   * Performs a PUT request with JSON body and optional timeout.
   */
  async put(url: string, data: any, options: RequestInit = {}, timeout?: number): Promise<any> {
    return this.sendBody('PUT', url, data, options, timeout);
  }

  /** Performs a PATCH request. Used with JSON Patch by the AEMaaCS Content Fragment Management API. */
  async patch(url: string, data: any, options: RequestInit = {}, timeout?: number): Promise<any> {
    return this.sendBody('PATCH', url, data, options, timeout);
  }

  private async sendBody(method: 'PUT' | 'PATCH', url: string, data: any, options: RequestInit, timeout?: number): Promise<any> {
    let body: BodyInit;
    const headers = options.headers instanceof Headers
      ? new Headers(options.headers)
      : new Headers(options.headers || {});

    if (data instanceof URLSearchParams) {
      body = data;
      headers.set('Content-Type', 'application/x-www-form-urlencoded');
    } else {
      body = JSON.stringify(data);
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
    }

    const fullUrl = this.buildUrlWithParams(url);
    const { headers: _, ...optionsWithoutHeaders } = options;
    return this.request(fullUrl, { ...optionsWithoutHeaders, method, body, headers }, timeout);
  }

  /**
   * Performs a POST request and returns the raw Response object to access headers.
   * Useful for endpoints that return Location headers (like workflow creation).
   * @param url Relative URL string
   * @param data Request body (object or URLSearchParams)
   * @param options Fetch options
   * @param timeout Optional timeout in ms
   * @returns Raw Response object
   */
  async postWithHeaders(url: string, data: any, options: RequestInit = {}, timeout?: number): Promise<Response> {
    if (!this.fetch) {
      throw new Error('AEMFetch not initialized. Call await init() before making requests.');
    }
    
    let body: BodyInit;
    const headers = options.headers instanceof Headers
      ? new Headers(options.headers)
      : new Headers(options.headers || {});
    
    if (data instanceof URLSearchParams) {
      body = data;
      headers.set('Content-Type', 'application/x-www-form-urlencoded');
    } else {
      body = JSON.stringify(data);
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
    }
    
    const fullUrl = this.buildUrlWithParams(url);
    const { timeoutId, signal } = this.getTimeoutOptions(timeout);
    if (timeout) {
      options.signal = signal;
    }
    
    try {
      return await this.send(fullUrl, {
        ...options,
        method: 'POST',
        body,
        headers
      });
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }
}
