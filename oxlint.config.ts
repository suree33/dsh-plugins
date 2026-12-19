import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import { selectJsPlugins } from "ultracite/oxlint/js-plugins";
import landmines from "ultracite/oxlint/landmines";

const jsPlugins = selectJsPlugins(["github", "sonarjs"]);

/**
 * Oxlint configuration with Ultracite's core, optional JS-plugin presets, and
 * one project exception: async test doubles return promises without awaiting.
 */
export default defineConfig({
  env: core.env,
  extends: [core, jsPlugins, antiSlop, landmines],
  ignorePatterns: core.ignorePatterns,
  jsPlugins: [...jsPlugins.jsPlugins, ...landmines.jsPlugins],
  overrides: [
    {
      files: ["**/*.test.js"],
      rules: {
        "require-await": "off",
      },
    },
  ],
});
