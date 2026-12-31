import { AEMFetch } from './aem.fetch.js';
import { createAEMError, AEM_ERROR_CODES } from './aem.errors.js';

/**
 * Client for the AEMaaCS Content Fragment Management API (OpenAPI, /adobe/sites/cf).
 * Spec: https://developer.adobe.com/experience-cloud/experience-manager-apis/api/stable/sites/
 *
 * Fragments are addressed by UUID, models by the base64url of their path. Every
 * change needs an If-Match header with the ETag of the representation it is based on.
 */
const FRAGMENTS = '/adobe/sites/cf/fragments';
const MODELS = '/adobe/sites/cf/models';
const DAM_ROOT = '/content/dam';
/** Maximum page size the API accepts. */
const MAX_PAGE = 50;
const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export interface CFField {
  name: string;
  type: string;
  multiple?: boolean;
  mimeType?: string;
  values?: unknown[];
}

export interface CFChanges {
  title?: string;
  description?: string;
  fields?: Record<string, unknown>;
}

type PatchOperation = { op: 'add' | 'replace'; path: string; value: unknown };
type Tagged = { data: any; etag: string };

/** A model ID is the base64url (no padding) of the model path. IDs are passed through. */
export const toModelId = (model: string): string =>
  model.startsWith('/') ? Buffer.from(model, 'utf8').toString('base64url') : model;

/** The create call takes the parent folder relative to /content/dam. */
const toRelativeParent = (path: string): string =>
  path === DAM_ROOT || path.startsWith(`${DAM_ROOT}/`) ? path.slice(DAM_ROOT.length) || '/' : path;

/** Converts a plain tool value to the typed `values` array of the API. */
export function toFieldValues(field: CFField, value: unknown): unknown[] {
  if (value === null || value === undefined) return [];
  // An array is a list of values, unless it is the JSON document of a single-value JSON field
  const list = Array.isArray(value) && (field.multiple || field.type !== 'json') ? value : [value];
  if (field.type !== 'text' && field.type !== 'long-text') return list;
  return list.map((v) => (typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v)));
}

export class ContentFragmentApi {
  constructor(private readonly fetch: AEMFetch) {}

  /** Lists fragments under a path. `offset` is emulated, because the API only pages with a cursor. */
  async list(params: { path: string; model?: string; limit: number; offset: number; cursor?: string }) {
    const { path, model, limit, offset } = params;
    const url = model ? `${FRAGMENTS}/search` : FRAGMENTS;
    const query = model
      ? { query: JSON.stringify({ filter: { path, modelIds: [toModelId(model)] } }) }
      : { path };
    const wanted = offset + limit;
    const items: any[] = [];
    let cursor = params.cursor;
    do {
      const page = await this.fetch.get(url, { ...query, limit: Math.min(MAX_PAGE, wanted - items.length), cursor });
      items.push(...(page.items || []));
      const next = page.cursor || undefined;
      if (next && next === cursor) break;
      cursor = next;
    } while (cursor && items.length < wanted);
    return {
      items: items.slice(offset, wanted),
      cursor,
      // The API sends no total: it is only known when everything was read from the start
      total: cursor || params.cursor ? undefined : items.length,
    };
  }

  async get(pathOrId: string, params?: Record<string, string>): Promise<Tagged> {
    const id = await this.resolveId(pathOrId);
    return this.fetch.getWithETag(this.fragmentUrl(id), params);
  }

  async create(params: CFChanges & { parentPath: string; title: string; model: string; name: string }): Promise<any> {
    const { parentPath, title, model, name, description, fields } = params;
    const modelId = toModelId(model);
    const body: Record<string, unknown> = { title, name, modelId, parentPath: toRelativeParent(parentPath) };
    if (description) body.description = description;
    if (fields && Object.keys(fields).length) {
      // The field types are mandatory in the payload, only the model knows them
      const { fields: modelFields = [] } = await this.fetch.get(`${MODELS}/${encodeURIComponent(modelId)}`);
      body.fields = Object.entries(fields).map(([fieldName, value]) => {
        const field = modelFields[this.fieldIndex(modelFields, fieldName, 'the model')];
        return {
          name: field.name,
          type: field.type,
          multiple: Boolean(field.multiple),
          ...(field.mimeType && { mimeType: field.mimeType }),
          values: toFieldValues(field, value),
        };
      });
    }
    return this.fetch.post(FRAGMENTS, body);
  }

  async update(pathOrId: string, variation: string, changes: CFChanges): Promise<void> {
    const url = await this.targetUrl(pathOrId, variation);
    await this.patch(url, await this.fetch.getWithETag(url), changes);
  }

  /** Reads one field, lets `change` compute the new value, and writes it with the ETag of that read. */
  async updateField<T>(
    pathOrId: string,
    variation: string,
    name: string,
    change: (value: string) => T & { result: string },
  ): Promise<T> {
    const url = await this.targetUrl(pathOrId, variation);
    const current = await this.fetch.getWithETag(url);
    const fields: CFField[] = current.data.fields || [];
    const value = fields[this.fieldIndex(fields, name, pathOrId)].values?.[0];
    if (value === undefined || value === null) {
      throw createAEMError(AEM_ERROR_CODES.RESOURCE_NOT_FOUND, `Field "${name}" is empty at ${pathOrId} (variation "${variation}").`);
    }
    // JSON fields can hold an object instead of a JSON string: keep what was there
    const isText = typeof value === 'string';
    const changed = change(isText ? value : JSON.stringify(value));
    await this.patch(url, current, { fields: { [name]: isText ? changed.result : JSON.parse(changed.result) } });
    return changed;
  }

  async delete(pathOrId: string, unlinkReferences: boolean): Promise<void> {
    // The API asks for the ETag of the representation with hydrated direct references
    const { data, etag } = await this.get(pathOrId, { references: 'direct-hydrated' });
    if (data.status === 'PUBLISHED' || data.status === 'MODIFIED') {
      throw createAEMError(
        AEM_ERROR_CODES.VALIDATION_FAILED,
        `Content fragment ${pathOrId} is published (status ${data.status}). AEM does not delete published fragments: unpublish it first.`,
      );
    }
    await this.fetch.delete(
      `${this.fragmentUrl(data.id)}${unlinkReferences ? '?unlinkReferences=true' : ''}`,
      { headers: { 'If-Match': etag } },
    );
  }

  /**
   * Creates a variation and returns its name. The API takes no name, it derives it from
   * the title: so create it with the name as title, then set the title and the fields.
   */
  async createVariation(pathOrId: string, name: string, changes: CFChanges & { title: string }): Promise<string> {
    const id = await this.resolveId(pathOrId);
    const created = await this.fetch.post(`${this.fragmentUrl(id)}/variations`, { title: name });
    const createdName = created.name || name;
    if (changes.title !== name || Object.keys(changes.fields || {}).length) {
      try {
        await this.update(id, createdName, changes);
      } catch (error: any) {
        throw createAEMError(
          AEM_ERROR_CODES.UPDATE_FAILED,
          `Variation "${createdName}" was created, but its title and fields were not set: ${error.message}. Fix the cause and use action "update", not "create".`,
        );
      }
    }
    return createdName;
  }

  async deleteVariation(pathOrId: string, name: string): Promise<void> {
    const url = this.variationUrl(await this.resolveId(pathOrId), name);
    const { etag } = await this.fetch.getWithETag(url);
    await this.fetch.delete(url, { headers: { 'If-Match': etag } });
  }

  private async patch(url: string, current: Tagged, changes: CFChanges): Promise<void> {
    const operations: PatchOperation[] = [];
    // "add" on an existing member replaces it (RFC 6902), so it also covers absent optional members
    if (changes.title) operations.push({ op: 'replace', path: '/title', value: changes.title });
    if (changes.description !== undefined) operations.push({ op: 'add', path: '/description', value: changes.description });
    const fields: CFField[] = current.data.fields || [];
    for (const [name, value] of Object.entries(changes.fields || {})) {
      const index = this.fieldIndex(fields, name, current.data.path || current.data.name || 'the fragment');
      operations.push({ op: 'add', path: `/fields/${index}/values`, value: toFieldValues(fields[index], value) });
    }
    if (!operations.length) {
      throw createAEMError(AEM_ERROR_CODES.INVALID_PARAMETERS, 'Nothing to update: pass title, description or fields');
    }
    await this.fetch.patch(url, operations, {
      headers: { 'Content-Type': 'application/json-patch+json', 'If-Match': current.etag },
    });
  }

  private fieldIndex(fields: CFField[], name: string, where: string): number {
    const index = fields.findIndex((f) => f.name === name);
    if (index < 0) {
      throw createAEMError(
        AEM_ERROR_CODES.INVALID_PARAMETERS,
        `Field "${name}" does not exist in ${where}. Available fields: ${fields.map((f) => f.name).join(', ') || 'none'}.`,
      );
    }
    return index;
  }

  /** Fragment path to UUID. A folder path lists its content, so only an exact match counts. */
  private async resolveId(pathOrId: string): Promise<string> {
    if (UUID.test(pathOrId)) return pathOrId;
    const result = await this.fetch.get(FRAGMENTS, { path: pathOrId, projection: 'minimal' });
    const match = (result.items || []).find((item: any) => item.path === pathOrId);
    if (!match) {
      throw createAEMError(AEM_ERROR_CODES.RESOURCE_NOT_FOUND, `No content fragment found at ${pathOrId}.`);
    }
    return match.id;
  }

  private async targetUrl(pathOrId: string, variation: string): Promise<string> {
    const id = await this.resolveId(pathOrId);
    return variation === 'master' ? this.fragmentUrl(id) : this.variationUrl(id, variation);
  }

  private fragmentUrl(id: string): string {
    return `${FRAGMENTS}/${id}`;
  }

  private variationUrl(id: string, name: string): string {
    return `${this.fragmentUrl(id)}/variations/${encodeURIComponent(name)}`;
  }
}
