import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // deploy.sh builds into .next-build beside the live build, then swaps.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  poweredByHeader: false,
  // The link that unlocks the workspace carries its key, so it stays out of the request log.
  logging: { incomingRequests: { ignore: [/[?&]key=/] } },
  // The dev badge sits on top of the sidebar buttons.
  devIndicators: false,
  // Ships its own binary and worker files, so it must load from node_modules.
  serverExternalPackages: ["@anthropic-ai/claude-agent-sdk"],
};

export default nextConfig;
