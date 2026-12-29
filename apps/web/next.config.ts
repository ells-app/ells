import type { NextConfig } from "next";
import { OLD_ADDRESSES } from "./src/lib/routes";

// The installed app serves plain files from the engine (scripts/build-desktop.mjs sets this).
const exporting = process.env.ELLS_EXPORT === "1";

const nextConfig: NextConfig = {
  // The development badge sits on the zoom-out button; errors are still reported without it.
  devIndicators: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // A static export has no server: neither cache components nor redirects exist there (the engine redirects instead).
  ...(exporting
    ? { output: "export" }
    : { cacheComponents: true, partialPrefetching: true, redirects: async () => OLD_ADDRESSES }),
};

export default nextConfig;
