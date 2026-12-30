const ENTITIES: Record<string, string> = {
  '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ', '&amp;': '&',
};

/**
 * Converts an HTML fragment to plain text, for error and status messages.
 * Tags are removed until none are left (so "<scr<x>ipt>" cannot leave a tag behind),
 * stray angle brackets are dropped, and entities are decoded in one pass (so
 * "&amp;lt;" becomes "&lt;", not "<"). The result is plain text: never use it as HTML.
 */
export function htmlToText(html: string): string {
  let text = html;
  let previous: string;
  do {
    previous = text;
    text = text.replace(/<[^<>]*>/g, ' ');
  } while (text !== previous);
  text = text.replace(/[<>]/g, ' ');
  text = text.replace(/&(?:lt|gt|quot|#39|apos|nbsp|amp);/g, (entity) => ENTITIES[entity]);
  return text.replace(/\s+/g, ' ').trim();
}
