import landmines from "@interfere/landmines/configs/all.json" with { type: "json" };
import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import { selectJsPlugins } from "ultracite/oxlint/js-plugins";

const jsPlugins = selectJsPlugins(["github", "sonarjs"]);

/**
 * Oxlint configuration with Ultracite's core, optional JS-plugin presets, and
 * landmines' upstream rules. Rules that conflict with Node's native test
 * conventions or this package layout are disabled explicitly.
 */
export default defineConfig({
  env: core.env,
  extends: [core, jsPlugins, antiSlop, landmines],
  ignorePatterns: core.ignorePatterns,
  jsPlugins: [
    ...jsPlugins.jsPlugins,
    { name: "landmines", specifier: "@interfere/landmines" },
  ],
  rules: {
    "landmines/no-comments": ["error", { allow: ["WARNING", "SAFETY"] }],
    "landmines/padding-between-statements": "off",
    "landmines/package-scripts": "off",
    "landmines/test-dir-only-cross-functional": "off",
  },
  overrides: [
    {
      files: ["**/*.test.js"],
      rules: {
        "require-await": "off",
      },
    },
  ],
});
