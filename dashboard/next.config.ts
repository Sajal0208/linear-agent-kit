import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // deploy.sh builds into .next-build while the live server keeps serving .next, then swaps.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  poweredByHeader: false,
};

export default nextConfig;
