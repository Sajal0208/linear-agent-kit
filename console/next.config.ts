import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // deploy.sh builds into .next-build beside the live build, then swaps.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  poweredByHeader: false,
};

export default nextConfig;
