const JCR_INTERNAL_PROPS = new Set([
  'jcr:created', 'jcr:createdBy', 'jcr:lastModified', 'jcr:lastModifiedBy',
  'jcr:uuid', 'jcr:baseVersion', 'jcr:predecessors', 'jcr:versionHistory',
  'jcr:isCheckedOut', 'jcr:mixinTypes',
  'cq:lastRolledout', 'cq:lastRolledoutBy', 'cq:lastReplicatedBy',
  'cq:lastReplicationAction', 'cq:lastModified', 'cq:lastModifiedBy',
  'rep:policy',
]);

const ALWAYS_KEEP = new Set(['jcr:primaryType', 'jcr:title', 'jcr:description']);
const SUMMARY_PROPS = new Set(['jcr:primaryType', 'sling:resourceType', 'jcr:title', 'cq:template']);

/** Default cut-off for long string values in "standard" verbosity. */
export const DEFAULT_MAX_VALUE_LENGTH = 500;

const isChildNode = (value: unknown) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Filters a node's properties by verbosity. Long strings are cut in "standard" mode
 * after maxValueLength characters (0 = never cut). "full" returns everything as is.
 */
export function filterProperties(obj: Record<string, any>, verbosity: string = 'standard', maxValueLength: number = DEFAULT_MAX_VALUE_LENGTH): Record<string, any> {
  if (verbosity === 'full') return obj;

  const filtered: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (ALWAYS_KEEP.has(key)) {
      filtered[key] = value;
    } else if (verbosity === 'summary') {
      if (SUMMARY_PROPS.has(key)) {
        filtered[key] = value;
      }
    } else {
      // Standard: exclude JCR internals
      if (!JCR_INTERNAL_PROPS.has(key)) {
        filtered[key] = typeof value === 'string' && maxValueLength > 0 && value.length > maxValueLength
          ? `${value.substring(0, maxValueLength)}...[truncated: ${value.length} characters in total. For the full value use getNodeContent with maxValueLength: 0, or getProperty]`
          : value;
      }
    }
  }
  return filtered;
}

/**
 * Filters a node tree. Child nodes are always kept (in "summary" too, so their
 * names are listed), and filtered with the same rules.
 */
export function filterNodeTree(node: Record<string, any>, verbosity: string = 'standard', depth: number = 0, maxDepth: number = 3, maxValueLength: number = DEFAULT_MAX_VALUE_LENGTH): Record<string, any> {
  if (verbosity === 'full') return node;

  const filtered = filterProperties(node, verbosity, maxValueLength);

  for (const [key, value] of Object.entries(node)) {
    if (isChildNode(value)) {
      filtered[key] = depth < maxDepth
        ? filterNodeTree(value, verbosity, depth + 1, maxDepth, maxValueLength)
        : filterProperties(value, 'summary');
    }
  }

  return filtered;
}
