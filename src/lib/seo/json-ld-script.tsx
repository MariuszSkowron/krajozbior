import { serializeJsonLd, type JsonLdObject } from "./json-ld";

/** One `<script type="application/ld+json">` block; the body is escaped by `serializeJsonLd`. */
export function JsonLdScript({ data }: { data: JsonLdObject }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
