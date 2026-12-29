import type { Metadata } from "next";
import type { ReactNode } from "react";

import { NOINDEX_PRIVATE } from "@/lib/seo/robots-meta";

// Every page under `/my` is the private area of an account: out of search results (SEO PR-A).
export const metadata: Metadata = NOINDEX_PRIVATE;

export default function MyLayout({ children }: Readonly<{ children: ReactNode }>) {
  return children;
}
