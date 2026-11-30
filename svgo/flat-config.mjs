import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { optimize } from "svgo";

// Resolve SVGO's internal parser and stringifier from its package directory
const svgoEntryDirectory = path.dirname(
  fileURLToPath(import.meta.resolve("svgo")),
);
const parserModuleUrl = pathToFileURL(
  path.resolve(svgoEntryDirectory, "../lib/parser.js"),
);
const stringifierModuleUrl = pathToFileURL(
  path.resolve(svgoEntryDirectory, "../lib/stringifier.js"),
);

/**
@type {{ parseSvg: (data: string, from?: string) => import('svgo').XastRoot }}
*/
const { parseSvg } = await import(parserModuleUrl.href);

/**
@type {{ stringifySvg: (data: import('svgo').XastRoot, userOptions?: import('svgo').StringifyOptions) => string }}
*/
const { stringifySvg } = await import(stringifierModuleUrl.href);

/**
@typedef {import('svgo').Config} SvgoConfig
@typedef {import('svgo').PluginConfig} SvgoPluginConfig
@typedef {import('svgo').CustomPlugin<Record<string, unknown>>} SvgoTypedCustomPlugin
@typedef {import('svgo').XastRoot} SvgoXastRoot
@typedef {import('svgo').StringifyOptions} SvgoStringifyOptions
@typedef {import('svgo').DataUri} SvgoDataUri
*/

/**
@typedef {{ name: string, params?: Record<string, unknown>, enabled?: boolean, fn?: SvgoTypedCustomPlugin['fn'] }} SvgoCustomPluginOverride
@typedef {(Exclude<SvgoPluginConfig, string> & { enabled?: boolean }) | SvgoCustomPluginOverride} SvgoFlatPluginObject
@typedef {SvgoPluginConfig | SvgoFlatPluginObject} SvgoFlatPluginConfig
*/

/**
@typedef {object} SvgoFlatConfigBlock
@property {string[]} [files] - Glob patterns of files this config block applies to. If omitted, applies to all non-ignored files.
@property {string[]} [ignores] - Glob patterns of files to exclude. If `files` and `plugins` are omitted, acts as a global ignore (matching ESLint flat config).
@property {boolean} [multipass] - Whether to run multiple optimization passes on matching files (defaults to `true`).
@property {number} [floatPrecision] - Precision of floating point numbers passed to plugins on matching files.
@property {SvgoStringifyOptions} [js2svg] - Options for serializing the SVG AST back to XML string on matching files.
@property {SvgoDataUri} [datauri] - Output as a Data URI string (`'base64' | 'enc' | 'unenc'`) on matching files.
@property {SvgoFlatPluginConfig[]} [plugins] - SVGO plugins (built-in names, `{ name, params }`, `{ name, enabled: false }`, or custom `{ name, fn }` objects).
*/

/**
Checks whether a config block is a standalone ESLint-style global ignore block.

@param {SvgoFlatConfigBlock} block - Config block to inspect
@returns {boolean} - True if block only defines `ignores`
*/
function isGlobalIgnoreBlock(block) {
  return Boolean(
    block.ignores &&
      !block.files &&
      !block.plugins &&
      block.multipass === undefined &&
      block.floatPrecision === undefined &&
      block.js2svg === undefined &&
      block.datauri === undefined,
  );
}

/**
Deduplicates plugins by name, deep-merges `params` and `overrides`,
and removes plugins explicitly disabled with `{ name, enabled: false }`.

@param {SvgoFlatPluginConfig[]} [basePlugins] - The plugin config that will be merged into
@param {SvgoFlatPluginConfig[]} [nextPlugins] - The plugin configs that will be merged into the basePlugins
@returns {SvgoPluginConfig[]} - The merged native SVGO plugin config array
*/
function mergePlugins(basePlugins = [], nextPlugins = []) {
  /**
  @type {Map<string, SvgoFlatPluginObject>}
  */
  const map = new Map();

  for (const item of [...basePlugins, ...nextPlugins]) {
    /**
    @type {SvgoFlatPluginObject}
    */
    const plugin = typeof item === "string" ? { name: item } : item;

    if (plugin.enabled === false) {
      map.delete(plugin.name);
      continue;
    }

    const existing = map.get(plugin.name);
    const { enabled: _ignored, ...cleanPlugin } = plugin;

    if (!existing) {
      map.set(plugin.name, cleanPlugin);
      continue;
    }

    const existingParameters = "params" in existing
      ? existing.params
      : undefined;
    const nextParameters = "params" in cleanPlugin
      ? cleanPlugin.params
      : undefined;

    const mergedParameters = {
      ...existingParameters,
      ...nextParameters,
    };

    if (existingParameters?.overrides || nextParameters?.overrides) {
      mergedParameters.overrides = {
        ...existingParameters?.overrides,
        ...nextParameters?.overrides,
      };
    }

    map.set(plugin.name, {
      ...existing,
      ...cleanPlugin,
      ...(Object.keys(mergedParameters).length > 0 && {
        params: mergedParameters,
      }),
    });
  }

  return /** @type {SvgoPluginConfig[]} */ (map.values().toArray());
}

/**
Checks if a relative path matches any glob pattern in a list.

@param {string} relativePath - The path to check
@param {string[]} patterns - The glob to check against
@returns {boolean} - True if the glob matches the path, false otherwise.
*/
function doesMatchAnyGlob(relativePath, patterns) {
  return patterns.some((pattern) => path.matchesGlob(relativePath, pattern));
}

/**
ESLint-style flat config wrapper for SVGO v4.

@param {SvgoFlatConfigBlock[]} configs - Array of flat configuration objects
@returns {SvgoConfig} - Basic SVGO config with custom plugin that delegates to SVGO's native `optimize()`
*/
export function defineConfig(configs) {
  /**
  @type {Map<string, SvgoConfig>}
  */
  const cache = new Map();

  // Extract ESLint-style global ignore blocks (blocks that only define `ignores`)
  const globalIgnores = configs
    .filter((block) => isGlobalIgnoreBlock(block))
    .flatMap((block) => block.ignores ?? []);

  // Resolve top-level base defaults for SVGO's outer config object
  const baseBlocks = configs.filter(
    (block) => !block.files && !isGlobalIgnoreBlock(block),
  );
  const baseFloatPrecision = baseBlocks.findLast(
    (b) => b.floatPrecision !== undefined,
  )?.floatPrecision;
  const baseDatauri = baseBlocks.findLast(
    (b) => b.datauri !== undefined,
  )?.datauri;
  let baseJs2svg;

  for (const [index, b] of baseBlocks.entries()) {
    if (!Object.hasOwn(baseBlocks, index)) {
      continue;
    }

    baseJs2svg = b.js2svg ? { ...baseJs2svg, ...b.js2svg } : baseJs2svg;
  }

  return {
    // Handled natively by the inner `optimize()` call per file
    multipass: false,
    ...(baseFloatPrecision !== undefined && {
      floatPrecision: baseFloatPrecision,
    }),
    ...(baseDatauri !== undefined && { datauri: baseDatauri }),
    ...(baseJs2svg !== undefined && { js2svg: baseJs2svg }),
    plugins: [
      {
        name: "svgo-flat-config-runner",
        fn: (root, _parameters, info) => {
          const relativePath = info.path
            ? path.relative(process.cwd(), info.path).replaceAll("\\", "/")
            : "";

          // Skip optimization entirely if file matches a global ignore pattern
          if (relativePath && doesMatchAnyGlob(relativePath, globalIgnores)) {
            return root;
          }

          const cacheKey = info.path || "__default__";
          let resolvedNativeConfig = cache.get(cacheKey);

          if (!resolvedNativeConfig) {
            /**
            @type {SvgoPluginConfig[]}
            */
            let resolvedPlugins = [];
            let isMultipassEnabled = true;
            /**
            @type {number | undefined}
            */
            let resolvedFloatPrecision;
            /**
            @type {SvgoStringifyOptions | undefined}
            */
            let resolvedJs2svg;
            /**
            @type {SvgoDataUri | undefined}
            */
            let resolvedDatauri;

            // Cascade through flat config blocks in order
            for (const block of configs) {
              if (isGlobalIgnoreBlock(block)) {
                continue;
              }

              // Skip if excluded by this block's `ignores`
              if (
                relativePath &&
                block.ignores &&
                doesMatchAnyGlob(relativePath, block.ignores)
              ) {
                continue;
              }

              const isMatch = !block.files ||
                doesMatchAnyGlob(relativePath, block.files);

              if (!isMatch) {
                continue;
              }

              if (block.multipass !== undefined) {
                isMultipassEnabled = block.multipass;
              }

              if (block.floatPrecision !== undefined) {
                resolvedFloatPrecision = block.floatPrecision;
              }

              if (block.js2svg !== undefined) {
                resolvedJs2svg = {
                  ...resolvedJs2svg,
                  ...block.js2svg,
                };
              }

              if (block.datauri !== undefined) {
                resolvedDatauri = block.datauri;
              }

              if (block.plugins) {
                resolvedPlugins = mergePlugins(resolvedPlugins, block.plugins);
              }
            }

            resolvedNativeConfig = {
              multipass: isMultipassEnabled,
              ...(resolvedFloatPrecision !== undefined && {
                floatPrecision: resolvedFloatPrecision,
              }),
              ...(resolvedJs2svg !== undefined && { js2svg: resolvedJs2svg }),
              ...(resolvedDatauri !== undefined && {
                datauri: resolvedDatauri,
              }),
              plugins: resolvedPlugins,
            };
            cache.set(cacheKey, resolvedNativeConfig);
          }

          // Run SVGO's native `optimize()` pipeline on the resolved config
          const serializedInput = stringifySvg(root);
          const optimized = optimize(serializedInput, {
            ...resolvedNativeConfig,
            ...(info.path && { path: info.path }),
          });

          // Replace root children in-place with the natively optimized AST
          const optimizedRoot = parseSvg(optimized.data, info.path);
          root.children = optimizedRoot.children;

          return null;
        },
      },
    ],
  };
}
