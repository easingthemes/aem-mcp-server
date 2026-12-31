import { LOGGER } from '../utils/logger.js';
import { htmlToText } from '../utils/html.js';

export interface AEMErrorDetails {
  [key: string]: any;
}

export class AEMOperationError extends Error {
  code: string;
  details?: AEMErrorDetails;
  recoverable?: boolean;
  retryAfter?: number;

  constructor(error: {
    code: string;
    message: string;
    details?: AEMErrorDetails;
    recoverable?: boolean;
    retryAfter?: number;
  }) {
    super(error.message);
    this.name = 'AEMOperationError';
    this.code = error.code;
    this.details = error.details;
    this.recoverable = error.recoverable;
    this.retryAfter = error.retryAfter;
  }
}

export const AEM_ERROR_CODES = {
  CONNECTION_FAILED: 'CONNECTION_FAILED',
  TIMEOUT: 'TIMEOUT',
  AUTHENTICATION_FAILED: 'AUTHENTICATION_FAILED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  INVALID_PATH: 'INVALID_PATH',
  INVALID_COMPONENT_TYPE: 'INVALID_COMPONENT_TYPE',
  INVALID_LOCALE: 'INVALID_LOCALE',
  INVALID_PARAMETERS: 'INVALID_PARAMETERS',
  RESOURCE_NOT_FOUND: 'RESOURCE_NOT_FOUND',
  COMPONENT_NOT_FOUND: 'COMPONENT_NOT_FOUND',
  PAGE_NOT_FOUND: 'PAGE_NOT_FOUND',
  UPDATE_FAILED: 'UPDATE_FAILED',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  REPLICATION_FAILED: 'REPLICATION_FAILED',
  QUERY_FAILED: 'QUERY_FAILED',
  INSUFFICIENT_PERMISSIONS: 'INSUFFICIENT_PERMISSIONS',
  SYSTEM_ERROR: 'SYSTEM_ERROR',
  RATE_LIMITED: 'RATE_LIMITED',
} as const;

export function createAEMError(
  code: string,
  message: string,
  details?: AEMErrorDetails,
  recoverable = false,
  retryAfter?: number
): AEMOperationError {
  return new AEMOperationError({ code, message, details, recoverable, retryAfter });
}

const MAX_DETAIL = 300;
const MAX_BODY = 2000;
/** Delay before retrying a transient error (502/503/504, network). Kept short for interactive tools. */
const TRANSIENT_RETRY_MS = 1000;
/** Upper limit for a server-sent Retry-After, so a tool call never waits minutes. */
const MAX_RETRY_AFTER_MS = 5000;

const clean = htmlToText;

/**
 * Pulls the useful part out of an AEM error body: Sling JSON (status.message,
 * error.class, error.message), Sling HTML (Status/Message divs, title) or plain text.
 * Returns '' when nothing useful is found. Truncated, so a large page never floods the output.
 */
export function describeAEMErrorBody(data: unknown): string {
  if (data === null || data === undefined) return '';
  let obj: any = data;
  if (typeof data === 'string') {
    const text = data.trim();
    if (!text) return '';
    try {
      obj = JSON.parse(text);
    } catch {
      if (/<html|<div|<body|<title/i.test(text)) {
        const pick = (re: RegExp) => clean(text.match(re)?.[1] || '');
        const parts = [
          pick(/<div[^>]*id=["']Message["'][^>]*>([\s\S]*?)<\/div>/i),
          pick(/<title[^>]*>([\s\S]*?)<\/title>/i),
        ].filter(Boolean);
        return truncate(Array.from(new Set(parts)).join(' - '));
      }
      return truncate(clean(text));
    }
  }
  if (typeof obj !== 'object') return truncate(String(obj));
  const parts = [
    obj['status.message'],
    obj.error?.class,
    obj.error?.message,
    typeof obj.error === 'string' ? obj.error : undefined,
    obj.message,
    obj.title && obj.title !== obj['status.message'] ? obj.title : undefined,
  ].filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim());
  if (parts.length === 0) return truncate(JSON.stringify(obj));
  return truncate(Array.from(new Set(parts)).join(' - '));
}

function truncate(text: string, max = MAX_DETAIL): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

const NETWORK_RETRY_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT']);

/**
 * Maps an error to an AEMOperationError. Only transient failures are marked
 * recoverable (retried): network errors, 502/503/504 and 429. A 4xx or a 500 is
 * deterministic and returned at once, with AEM's own status and message.
 */
export function handleAEMHttpError(error: any, operation: string): AEMOperationError {
  if (error instanceof AEMOperationError) return error;
  if (error?.response) {
    const status = error.response.status;
    const rawData = error.response.data;
    const data = typeof rawData === 'string' ? truncate(rawData, MAX_BODY) : rawData;
    const detail = describeAEMErrorBody(rawData);
    const withDetail = (base: string) => `${base} (HTTP ${status})${detail ? `: ${detail}` : ''}`;
    switch (status) {
      case 401:
        return createAEMError(AEM_ERROR_CODES.AUTHENTICATION_FAILED, withDetail('Authentication failed. Check AEM credentials.'), { status, data, operation });
      case 403:
        return createAEMError(AEM_ERROR_CODES.INSUFFICIENT_PERMISSIONS, withDetail('Insufficient permissions for this operation.'), { status, data, operation });
      case 404:
        return createAEMError(AEM_ERROR_CODES.RESOURCE_NOT_FOUND, withDetail('Resource not found in AEM.'), { status, data, operation });
      case 412:
        return createAEMError(AEM_ERROR_CODES.UPDATE_FAILED, withDetail('The content was changed by someone else in the meantime. Read it again, then repeat the change.'), { status, data, operation });
      case 429: {
        const header = error.response.headers?.['retry-after'] ?? error.response.headers?.get?.('retry-after');
        const retryAfter = Math.min(header ? parseInt(header) * 1000 || MAX_RETRY_AFTER_MS : MAX_RETRY_AFTER_MS, MAX_RETRY_AFTER_MS);
        return createAEMError(AEM_ERROR_CODES.RATE_LIMITED, withDetail('Rate limit exceeded.'), { status, data, operation }, true, retryAfter);
      }
      case 502:
      case 503:
      case 504:
        return createAEMError(AEM_ERROR_CODES.SYSTEM_ERROR, withDetail('AEM is temporarily unavailable.'), { status, data, operation }, true, TRANSIENT_RETRY_MS);
      default:
        return createAEMError(
          status >= 500 ? AEM_ERROR_CODES.SYSTEM_ERROR : AEM_ERROR_CODES.UPDATE_FAILED,
          withDetail(`AEM ${operation} failed`),
          { status, data, operation },
        );
    }
  }
  const code = error?.code || error?.cause?.code;
  if (code && NETWORK_RETRY_CODES.has(code)) {
    return createAEMError(AEM_ERROR_CODES.CONNECTION_FAILED, `Cannot connect to AEM instance (${code}). Check host and network.`, { originalError: error.message, code }, true, TRANSIENT_RETRY_MS);
  }
  if (code === 'ENOTFOUND') {
    return createAEMError(AEM_ERROR_CODES.CONNECTION_FAILED, 'Cannot resolve the AEM host name. Check the host.', { originalError: error.message, code });
  }
  if (code === 'ETIMEDOUT' || error?.name === 'AbortError' || error?.name === 'TimeoutError') {
    // A timed-out write may still have been applied: do not retry it blindly.
    return createAEMError(AEM_ERROR_CODES.TIMEOUT, 'Request to AEM timed out.', { originalError: error.message });
  }
  return createAEMError(AEM_ERROR_CODES.SYSTEM_ERROR, `Unexpected error during ${operation}: ${error?.message}`, { originalError: error?.message });
}

export async function safeExecute<T>(operation: () => Promise<T>, operationName: string, maxRetries = 3): Promise<T> {
  let lastError: any;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error: any) {
      lastError = handleAEMHttpError(error, operationName);
      if (!lastError.recoverable || attempt === maxRetries) {
        break;
      }
      const delay = Math.min(lastError.retryAfter || TRANSIENT_RETRY_MS * attempt, MAX_RETRY_AFTER_MS);
      LOGGER.warn(`[${operationName}] Attempt ${attempt} failed, retrying in ${delay}ms:`, lastError.message);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

const ERROR_SUGGESTIONS: Record<string, { suggestion: string; alternatives: string[] }> = {
  COMPONENT_NOT_FOUND: {
    suggestion: 'Check the component resourceType spelling. Use getComponents to list all available components.',
    alternatives: ['scanPageComponents to find components on a specific page', 'searchContent to search by partial name'],
  },
  PAGE_NOT_FOUND: {
    suggestion: 'Verify the page path exists. Use listPages or enhancedPageSearch to find pages.',
    alternatives: ['listPages to list children of a parent path', 'enhancedPageSearch for fulltext page search'],
  },
  RESOURCE_NOT_FOUND: {
    suggestion: 'The path may not exist or may have a different structure. Use getNodeContent with depth:1 to explore.',
    alternatives: ['listChildren to see what exists at the parent path'],
  },
  AUTHENTICATION_FAILED: {
    suggestion: 'Check credentials. For Basic Auth: verify username/password. For OAuth: verify client ID/secret and IMS endpoint.',
    alternatives: [],
  },
  INVALID_PATH: {
    suggestion: 'Paths must start with /content, /content/dam, /conf, or /content/experience-fragments.',
    alternatives: ['fetchSites to discover valid site roots'],
  },
  INVALID_COMPONENT_TYPE: {
    suggestion: 'The resourceType may be incorrect. Use getComponents to list valid component types.',
    alternatives: ['scanPageComponents to see what components exist on a page'],
  },
  TIMEOUT: {
    suggestion: 'AEM may be under load or restarting. Retry after a few seconds.',
    alternatives: [],
  },
  CONNECTION_FAILED: {
    suggestion: 'AEM instance may not be running. Check the configured URL and port.',
    alternatives: [],
  },
};

export function createSuccessResponse<T>(data: T, operation: string) {
  return {
    success: true,
    operation,
    timestamp: new Date().toISOString(),
    data
  };
}

export function createErrorResponse(error: AEMOperationError, operation: string) {
  const hints = ERROR_SUGGESTIONS[error.code] || {};
  return {
    success: false,
    operation,
    timestamp: new Date().toISOString(),
    error: {
      code: error.code,
      message: error.message,
      details: error.details,
      recoverable: error.recoverable,
      retryAfter: error.retryAfter,
      ...(hints.suggestion && { suggestion: hints.suggestion }),
      ...(hints.alternatives?.length && { alternatives: hints.alternatives }),
    }
  };
}
