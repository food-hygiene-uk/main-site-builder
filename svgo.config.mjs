import { defineConfig } from "./svgo/flat-config.mjs";

export default defineConfig([
  // 1. Global base config (applies to all files)
  {
    multipass: true,
    plugins: [
      {
        name: "preset-default",
      },
    ],
  },

  // 2. File-specific cascade (merges into prior matching blocks)
  {
    files: ["dist/images/mascot.svg"],
    plugins: [
      {
        name: "preset-default",
        params: {
          overrides: {
            cleanupIds: {
              preserve: [
                "eye-left",
                "eye-right",
                "eyebrow-left",
                "eyebrow-right",
              ],
              preservePrefixes: ["eye-left-", "eye-right-"],
              remove: true,
              minify: false,
              force: true,
            },
            inlineStyles: false, // Causes duplication of nested styles.
            minifyStyles: false, // Fails on current SVGO because it's using outdated parser
          },
        },
      },
    ],
  },
]);
