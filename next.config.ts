import type { NextConfig } from "next";

import { securityHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  // `next dev` would otherwise (re)generate the agent instruction files in the repository.
  agentRules: false,
  headers: async () => securityHeaders(process.env.NODE_ENV === "development"),
};

export default nextConfig;
