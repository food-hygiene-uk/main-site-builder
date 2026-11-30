import { copy, emptyDir, ensureDir } from "@std/fs";
import { escape } from "@std/html/entities";
import { mapConcurrent } from "./generate-site/max-concurrent.mts";
import { outputEstablishmentDetailPage } from "./pages/establishment-detail/establishment-detail.mts";
import { fetchLocalAuthorityData } from "./generate-site/fetch-data.mts";
import { generateSitemap } from "./generate-site/output-sitemap.mts";
import { outputHomepagePage } from "./pages/homepage/homepage.mts";
import * as api from "./ratings-data/rest.mts";
import { outputLocalAuthorityListPage } from "./pages/local-authority-list/local-authority-list.mts";
import { outputLocalAuthoritySitemap } from "./generate-site/output-local-authority-sitemap.mts";
import { outputLocalAuthorityDetailPage } from "./pages/local-authority-detail/local-authority-detail.mts";
import { readLocalAuthorityData } from "./lib/local-authority/local-authority.mts";
import { config } from "./lib/config/config.mts";
import { outputAboutPage } from "./pages/about/about.mts";
import { outputSearchPage } from "./pages/search/search.mts";
import { outputListsPage } from "./pages/lists/lists.mts";
import { outputListDetailPage } from "./pages/list-detail/list-detail.mts";
import { outputListSharedPage } from "./pages/list-shared/list-shared.mts";
import { outputRegionMapJS } from "./generate-site/output-region-map-js.mts";
import { itlRegionSlugs } from "./lib/region/region.mts";
import postcss from "postcss";
import cssnano from "cssnano";
import postcssPresetEnv from "postcss-preset-env";

// Ensure build/dist directories exist
console.log("Setting up directories...");
await ensureDir("build");

await emptyDir("dist");
await ensureDir("dist/about");
await ensureDir("dist/search");
await ensureDir("dist/l");
await ensureDir("dist/lists");
await ensureDir("dist/lists/detail");
await ensureDir("dist/lists/shared");
await ensureDir("dist/scripts");
await ensureDir("dist/sitemap");
await ensureDir("dist/components");
await ensureDir("dist/utils");

for (const regionSlug of itlRegionSlugs) {
  await ensureDir(`dist/region-${regionSlug}`);
}

// Copy needed files to dist directory
await copy("assets", "dist", { overwrite: true });
await copy("src/scripts", "dist/scripts", { overwrite: true });

/**
Move CSS into mascot vector image
*/
{
  const SOURCE_SVG = "./dist/images/mascot.svg";
  const ANIMATION_CSS = "./dist/images/mascot.css";
  const OUTPUT_SVG = "./dist/images/mascot.svg";

  const [rawSvg, rawCss] = await Promise.all([
    Deno.readTextFile(SOURCE_SVG),
    Deno.readTextFile(ANIMATION_CSS),
  ]);

  const processedCss = await postcss([postcssPresetEnv(), cssnano()]).process(
    rawCss,
    {
      from: undefined,
    },
  );

  console.dir(processedCss.css, { depth: 0 });

  // 2. Inject your CSS wrapped in CDATA right before the closing </svg> tag
  const styleBlock =
    `<style type="text/css"><![CDATA[\n${processedCss.css}\n]]></style>\n</svg>`;
  const finalSvg = rawSvg.replace(/<\/svg>\s*$/i, () => styleBlock);

  await Deno.writeTextFile(OUTPUT_SVG, finalSvg);
}

const components = [
  "establishment-display",
  "establishment-list",
  "list-selection-button",
  "modal",
];

for (const component of components) {
  await copy(`src/components/${component}`, `dist/components/${component}`, {
    overwrite: true,
  });
}

await copy(
  "src/browser/components/establishment-card",
  "dist/components/establishment-card",
  { overwrite: true },
);

await copy(`src/browser/utils/`, `dist/utils/`, {
  overwrite: true,
});

const baseURL = config.BASE_URL;

// Update robots.txt to include BASE_URL
const robotsTxtPath = "dist/robots.txt";
let robotsTxtContent = await Deno.readTextFile(robotsTxtPath);
robotsTxtContent = robotsTxtContent.replace(
  /Sitemap: \//,
  () => `Sitemap: ${escape(baseURL)}/`,
);
await Deno.writeTextFile(robotsTxtPath, robotsTxtContent);

// Update sitemap.xml to include BASE_URL
const sitemapXmlPath = "dist/sitemap.xml";
let sitemapXmlContent = await Deno.readTextFile(sitemapXmlPath);
sitemapXmlContent = sitemapXmlContent.replaceAll(
  "<loc>/",
  () => `<loc>${escape(baseURL)}/`,
);
await Deno.writeTextFile(sitemapXmlPath, sitemapXmlContent);

console.log("Fetching authority data...");
const authoritiesResponse = await api.authorities();

console.time("fetchLocalAuthorityData");
const allLocalAuthorities = await fetchLocalAuthorityData(
  authoritiesResponse.authorities,
);
console.timeEnd("fetchLocalAuthorityData");

// Output all local authorities on the index page
console.time("outputRegionIndex");
await outputLocalAuthorityListPage(allLocalAuthorities);
await outputRegionMapJS(allLocalAuthorities);
console.timeEnd("outputRegionIndex");

// Use all authorities in CI, otherwise just use the first one
const localAuthorities = Deno.env.get("CI") ? allLocalAuthorities : [
  allLocalAuthorities.find(
    (authority) => authority.RegionName === "Northern Ireland",
  )!,
  allLocalAuthorities.find(
    (authority) => authority.Name === "Shetland Islands",
  )!,
  allLocalAuthorities.find(
    (authority) => authority.RegionName === "Wales",
  )!,
  allLocalAuthorities.find(
    (authority) => authority.Name === "Oadby and Wigston",
  )!,
];

console.time("mapConcurrent");
await mapConcurrent(localAuthorities, 10, async (localAuthority) => {
  const name = localAuthority.Name;
  const establishments = await readLocalAuthorityData(localAuthority);

  const timerName = `outputLocalAuthority-${name}`;
  console.time(timerName);
  await outputEstablishmentDetailPage(localAuthority, establishments);
  await outputLocalAuthorityDetailPage(localAuthority, establishments);
  await outputLocalAuthoritySitemap(localAuthority, establishments);
  console.timeEnd(timerName);
});
console.timeEnd("mapConcurrent");

console.time("generateSitemap");
await generateSitemap(localAuthorities);
console.timeEnd("generateSitemap");

console.time("outputHomepage");
await outputHomepagePage();
console.timeEnd("outputHomepage");

console.time("outputAbout");
await outputAboutPage();
console.timeEnd("outputAbout");

console.time("outputSearch");
await outputSearchPage();
console.timeEnd("outputSearch");

console.time("outputListsPages");
await outputListsPage();
await outputListDetailPage();
await outputListSharedPage();
console.timeEnd("outputListsPages");
