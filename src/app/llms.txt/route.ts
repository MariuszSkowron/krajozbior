import { llmsText } from "@/lib/seo/llms-text";
import { siteUrl } from "@/lib/site-url";

// The address comes from the setting read at run time, not at build (the image is built without it).
export const dynamic = "force-dynamic";

export function GET(): Response {
  return new Response(llmsText(siteUrl()), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
