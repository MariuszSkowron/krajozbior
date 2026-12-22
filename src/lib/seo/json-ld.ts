// Structured data (schema.org, JSON-LD) of the public pages (SEO PR-C). Only what a guest sees on
// the page itself (the one exception: the profile of the founder, see `structured-data.ts`): the
// same title, description, photo and address as the metadata, never a draft, an unpublished
// collection, a cancelled event or a field of an explorer.
//
// The text comes from curators, so the block is serialized with the characters that could end a
// `<script>` element or break the line in older parsers written as `\uXXXX` escapes.

export type JsonLdValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonLdValue[]
  | { readonly [key: string]: JsonLdValue };

export type JsonLdObject = { readonly [key: string]: JsonLdValue };

const UNSAFE_IN_SCRIPT = /[<>&\u2028\u2029]/g;

function escapeChar(char: string): string {
  return `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
}

/** JSON for the body of `<script type="application/ld+json">`: no `<`, `>`, `&`, U+2028 or U+2029 survives. */
export function serializeJsonLd(data: JsonLdObject): string {
  return JSON.stringify(data).replace(UNSAFE_IN_SCRIPT, escapeChar);
}

/** A node of the graph; the context is added once, on the top. */
export function jsonLd(type: string, fields: JsonLdObject): JsonLdObject {
  return { "@context": "https://schema.org", "@type": type, ...fields };
}

/** A copy of the fields without the ones that are `undefined`, `null` or an empty string. */
export function present(fields: Readonly<Record<string, JsonLdValue | undefined>>): JsonLdObject {
  const kept: Record<string, JsonLdValue> = {};

  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== null && value !== "") {
      kept[key] = value;
    }
  }

  return kept;
}
