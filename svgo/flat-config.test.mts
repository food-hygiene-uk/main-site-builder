import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { type CustomPlugin, optimize } from "svgo";
import { defineConfig } from "./flat-config.mjs";

const regExp = {
  containerStyle: /@container style\(--motion: no-preference\)/,
  dataOptimized: /data-optimized="mascot"/,
  eyebrowRight: /id="eyebrow-right"/,
  eyeRight: /id="eye-right"/,
  eyeRightPupil: /id="eye-right-pupil"/,
  eyeRightShine1: /id="eye-right-shine-1"/,
  eyeRightShine2: /id="eye-right-shine-2"/,
  height200: /height="200"/,
  keepComment: /<!--\s*keep comment\s*-->/,
  notActive: /svg:not\(\.active\) &/,
  path10: /id="path1-0"/,
  percisionLow: /10.1/,
  percisionHigh: /10.1235/,
  unusedWrapper: /id="unused-wrapper"/,
  viewBox: /viewBox=/,
  width200: /width="200"/,
};

const createShrinkingPlugin = (
  onPass: () => void,
): CustomPlugin<Record<string, unknown>> => ({
  name: "step-shrinker",
  fn: () => ({
    element: {
      enter: (node) => {
        if (node.name !== "svg") {
          return;
        }

        onPass();
        const current = node.attributes["data-steps"] ?? "aaa";
        if (current.length > 1) {
          node.attributes["data-steps"] = current.slice(1);
        }
      },
    },
  }),
});

/**
Helper to resolve an absolute path relative to `process.cwd()` so
`path.relative(process.cwd(), info.path)` matches repo-relative globs cleanly.

@param relativePath - Path string to process
@returns - Resolved repository path
*/
function repositoryPath(relativePath: string): string {
  return path.resolve(process.cwd(), relativePath);
}

/**
Mirrors Inkscape export structure:
- Has `width` and `height`, NO `viewBox`
- Uses eccentric ellipses (`rx !== ry`) so `convertShapeToPath` turns them into `<path>` tags
  (testing that `mergePaths: false` actually prevents merging adjacent same-fill paths)
- Contains `<style><![CDATA[ ... ]]></style>` with `@container` and `&` nesting targeting `#eye-*` IDs
*/
const SAMPLE_MASCOT_SVG = `
<svg xmlns="http://w3.org" width="200" height="200">
  <g id="unused-wrapper">
    <g id="eyes">
      <g id="eye-right">
        <ellipse id="eye-right-pupil" cx="100" cy="100" rx="20" ry="15" fill="#320c23" />
        <ellipse id="eye-right-shine-1" cx="105" cy="95" rx="6" ry="4" fill="#fbfdef" />
        <ellipse id="eye-right-shine-2" cx="95" cy="105" rx="4" ry="3" fill="#fbfdef" />
      </g>
      <g id="eyebrow-right">
        <path id="path1-0" d="M 80 70 L 120 70" stroke="#000" />
      </g>
    </g>
  </g>
  <style type="text/css"><![CDATA[
    #eye-right {
      animation: blink 4s infinite;
    }
    #eye-right-pupil {
      transform: translate(var(--look-x, 0), var(--look-y, 0));
      svg:not(.active) & {
        @container style(--motion: no-preference) {
          animation: idle-look 6s infinite;
        }
      }
    }
  ]]></style>
</svg>
`;

const SAMPLE_PRECISION_SVG = `
<svg xmlns="http://w3.org" viewBox="0 0 100 100">
  <path d="M 10.123456 20.654321 L 80.987654 90.111111 Z" fill="#ff0000" />
</svg>
`;

describe("defineConfig (SVGO ESLint-style Flat Config)", () => {
  describe("Base configuration & cascading overrides", () => {
    it("applies base preset-default to unmatched files (stripping unused IDs and merging same-fill paths)", () => {
      const simpleIconSvg = `
        <svg xmlns="http://w3.org" width="100" height="100">
          <g id="eye-right">
            <path id="eye-right-shine-1" d="M 0 0 L 10 0 L 10 10 Z" fill="#fbfdef" />
            <path id="eye-right-shine-2" d="M 20 20 L 30 20 L 30 30 Z" fill="#fbfdef" />
          </g>
        </svg>
      `;

      const config = defineConfig([
        {
          plugins: ["preset-default"],
        },
        {
          files: ["dist/images/mascot.svg"],
          plugins: [
            {
              name: "preset-default",
              params: {
                overrides: {
                  cleanupIds: {
                    preserve: ["eye-right"],
                    preservePrefixes: ["eye-right-"],
                  },
                  mergePaths: false,
                },
              },
            },
          ],
        },
      ]);

      const iconResult = optimize(simpleIconSvg, {
        ...config,
        path: repositoryPath("dist/images/icon.svg"),
      });

      assert.doesNotMatch(iconResult.data, regExp.eyeRight);
      assert.doesNotMatch(iconResult.data, regExp.eyeRightShine1);
      // Both #fbfdef paths get merged into 1 <path> when mergePaths is active
      assert.equal((iconResult.data.match(/<path/g) || []).length, 1);
    });

    it("preserves targeted IDs, keeps separate paths, and preserves modern <style> on mascot.svg", () => {
      const config = defineConfig([
        {
          plugins: ["preset-default"],
        },
        {
          files: ["dist/images/mascot.svg"],
          multipass: true,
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
                  },
                  mergePaths: false,
                  inlineStyles: false,
                  minifyStyles: false,
                },
              },
            },
          ],
        },
      ]);

      const mascotResult = optimize(SAMPLE_MASCOT_SVG, {
        ...config,
        path: repositoryPath("dist/images/mascot.svg"),
      });

      // When `<style>` is present, SVGO's cleanupIds preserves all IDs in the file
      assert.match(mascotResult.data, regExp.unusedWrapper);
      assert.match(mascotResult.data, regExp.path10);
      assert.match(mascotResult.data, regExp.eyeRight);
      assert.match(mascotResult.data, regExp.eyeRightPupil);
      assert.match(mascotResult.data, regExp.eyeRightShine1);
      assert.match(mascotResult.data, regExp.eyeRightShine2);
      assert.match(mascotResult.data, regExp.eyebrowRight);

      // `mergePaths: false` prevented merging the two #fbfdef shine ellipses into a single path
      assert.equal((mascotResult.data.match(/<ellipse/g) || []).length, 3);

      // Modern CSS (@container + & nesting) inside <style> survived without csso crashing or inlining
      assert.match(mascotResult.data, regExp.containerStyle);
      assert.match(mascotResult.data, regExp.notActive);
    });

    it("preserves Inkscape width and height without adding a viewBox by default", () => {
      const config = defineConfig([
        {
          plugins: ["preset-default"],
        },
      ]);

      const result = optimize(SAMPLE_MASCOT_SVG, {
        ...config,
        path: repositoryPath("dist/images/mascot.svg"),
      });

      assert.match(result.data, regExp.width200);
      assert.match(result.data, regExp.height200);
      assert.doesNotMatch(result.data, regExp.viewBox);
    });

    it("deep-merges preset-default overrides across multiple matching blocks", () => {
      const config = defineConfig([
        {
          plugins: [
            {
              name: "preset-default",
              params: {
                overrides: {
                  cleanupIds: {
                    preserve: ["eye-right"],
                    preservePrefixes: ["eye-right-"],
                  },
                  inlineStyles: false,
                  minifyStyles: false,
                },
              },
            },
          ],
        },
        {
          files: ["dist/images/**/*.svg"],
          plugins: [
            {
              name: "preset-default",
              params: {
                overrides: {
                  mergePaths: false,
                },
              },
            },
          ],
        },
      ]);

      const result = optimize(SAMPLE_MASCOT_SVG, {
        ...config,
        path: repositoryPath("dist/images/mascot.svg"),
      });

      // Preserved from block 1 AND mergePaths: false from block 2
      assert.match(result.data, regExp.eyeRight);
      assert.equal((result.data.match(/<path|<ellipse/g) || []).length, 4);
    });
  });

  describe("Ignores (global and per-block)", () => {
    it("skips optimization completely when file matches a global ignore block", () => {
      const rawSvg =
        `<svg xmlns="http://w3.org"><!-- keep comment --><rect width="10" height="10"/></svg>`;

      const config = defineConfig([
        {
          ignores: ["dist/images/raw/**"],
        },
        {
          plugins: ["preset-default"],
        },
      ]);

      const result = optimize(rawSvg, {
        ...config,
        path: repositoryPath("dist/images/raw/unoptimized.svg"),
      });

      assert.match(result.data, regExp.keepComment);
    });

    it("skips a specific config block when excluded by per-block ignores", () => {
      const config = defineConfig([
        {
          plugins: ["preset-default"],
        },
        {
          files: ["dist/images/*.svg"],
          ignores: ["dist/images/mascot.svg"],
          plugins: ["removeDimensions"],
        },
      ]);

      const otherResult = optimize(SAMPLE_MASCOT_SVG, {
        ...config,
        path: repositoryPath("dist/images/other.svg"),
      });
      const mascotResult = optimize(SAMPLE_MASCOT_SVG, {
        ...config,
        path: repositoryPath("dist/images/mascot.svg"),
      });

      assert.doesNotMatch(otherResult.data, regExp.width200);
      assert.match(mascotResult.data, regExp.width200);
    });
  });

  describe("Plugin enabling & disabling (`enabled: false`)", () => {
    it("removes a plugin added in an earlier block when `enabled: false` is set", () => {
      const config = defineConfig([
        {
          plugins: ["preset-default", "removeDimensions"],
        },
        {
          files: ["dist/images/mascot.svg"],
          plugins: [{ name: "removeDimensions", enabled: false }],
        },
      ]);

      const mascotResult = optimize(SAMPLE_MASCOT_SVG, {
        ...config,
        path: repositoryPath("dist/images/mascot.svg"),
      });

      assert.match(mascotResult.data, regExp.width200);
      assert.match(mascotResult.data, regExp.height200);
    });

    it("allows re-enabling a disabled plugin in a subsequent block", () => {
      const config = defineConfig([
        {
          plugins: ["preset-default", "removeDimensions"],
        },
        {
          files: ["dist/images/*.svg"],
          plugins: [{ name: "removeDimensions", enabled: false }],
        },
        {
          files: ["dist/images/mascot.svg"],
          plugins: [{ name: "removeDimensions", enabled: true }],
        },
      ]);

      const mascotResult = optimize(SAMPLE_MASCOT_SVG, {
        ...config,
        path: repositoryPath("dist/images/mascot.svg"),
      });

      assert.doesNotMatch(mascotResult.data, regExp.width200);
    });
  });

  describe("Custom inline plugins (`.fn`)", () => {
    it("executes custom inline plugins and merges their params across blocks", () => {
      const attributeInjectorPlugin: CustomPlugin = {
        name: "custom-attr-injector",
        params: { attrName: "data-optimized", attrValue: "base" },
        fn: (_root, parameters) => ({
          element: {
            enter: (node) => {
              if (
                node.name === "svg" &&
                parameters.attrName &&
                parameters.attrValue
              ) {
                node.attributes[parameters.attrName] = parameters.attrValue;
              }
            },
          },
        }),
      };
      const config = defineConfig([
        {
          plugins: [
            attributeInjectorPlugin as CustomPlugin<Record<string, unknown>>,
          ],
        },
        {
          files: ["dist/images/mascot.svg"],
          plugins: [
            {
              name: "custom-attr-injector",
              params: { attrValue: "mascot" },
            },
          ],
        },
      ]);
      const result = optimize(SAMPLE_MASCOT_SVG, {
        ...config,
        path: repositoryPath("dist/images/mascot.svg"),
      });
      assert.match(result.data, regExp.dataOptimized);
    });
  });
  describe("Per-file multipass & floatPrecision", () => {
    it("respects per-file multipass: false vs multipass: true", () => {
      let passCountSingle = 0;
      let passCountMulti = 0;
      const singleConfig = defineConfig([
        {
          multipass: false,
          plugins: [createShrinkingPlugin(() => passCountSingle++)],
        },
      ]);
      const multiConfig = defineConfig([
        {
          multipass: true,
          plugins: [createShrinkingPlugin(() => passCountMulti++)],
        },
      ]);
      const input = '<svg xmlns="http://w3.org" data-steps="aaa" />';
      optimize(input, { ...singleConfig, path: repositoryPath("single.svg") });
      optimize(input, { ...multiConfig, path: repositoryPath("multi.svg") });
      assert.equal(passCountSingle, 1);
      assert.equal(passCountMulti, 3);
    });
    it("applies per-file floatPrecision overrides cleanly", () => {
      const config = defineConfig([
        {
          floatPrecision: 1,
          plugins: ["preset-default"],
        },
        {
          files: ["dist/images/high-precision.svg"],
          floatPrecision: 4,
          plugins: ["preset-default"],
        },
      ]);
      const lowPrecision = optimize(SAMPLE_PRECISION_SVG, {
        ...config,
        path: repositoryPath("dist/images/low-precision.svg"),
      });
      const highPrecision = optimize(SAMPLE_PRECISION_SVG, {
        ...config,
        path: repositoryPath("dist/images/high-precision.svg"),
      });
      assert.match(lowPrecision.data, regExp.percisionLow);
      assert.doesNotMatch(lowPrecision.data, regExp.percisionHigh);
      assert.match(highPrecision.data, regExp.percisionHigh);
    });
  });
  describe("Top-level config extraction & caching", () => {
    it("exposes base js2svg and datauri options on the returned SVGO config", () => {
      const config = defineConfig([
        {
          datauri: "enc",
          js2svg: { pretty: true, indent: 4 },
          plugins: ["preset-default"],
        },
      ]);
      assert.equal(config.datauri, "enc");
      assert.deepEqual(config.js2svg, { pretty: true, indent: 4 });
    });
    it("caches resolved config per file path across multiple invocations", () => {
      let someCallCount = 0;
      const files: string[] = new Proxy(["dist/images/cached.svg"], {
        get(target, property, receiver) {
          if (property === "some") {
            someCallCount++;
          }
          return Reflect.get(target, property, receiver);
        },
      });
      const config = defineConfig([
        {
          files,
          plugins: ["preset-default"],
        },
      ]);
      const filePath = repositoryPath("dist/images/cached.svg");
      optimize(SAMPLE_MASCOT_SVG, { ...config, path: filePath });
      optimize(SAMPLE_MASCOT_SVG, { ...config, path: filePath });
      assert.equal(someCallCount, 1);
    });
  });
});
