// Packs the app the way npm would, unpacks it where nothing else is installed, and fails unless it holds everything it runs with.
// Also packs each library under packages/ and fails unless its tarball holds the built code and none of its sources.
// Run it after `pnpm build`; the pack step itself rebuilds first (prepack).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const appDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const boatSource = join(appDir, "..", "..", "packages", "boat", "src", "index.ts");

const run = (cmd, args, cwd, env = process.env) =>
  execFileSync(cmd, args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** The checks as data: a label and the problem it found, or null when it passes. */
const checkManifest = (manifest) => [
  [
    "package.json has no workspace: specifier",
    JSON.stringify(manifest).includes("workspace:") ? "a workspace: specifier is in the packed package.json" : null,
  ],
  [
    "package.json dependencies name no @route-comfort/ package",
    Object.keys(manifest.dependencies ?? {}).some((name) => name.startsWith("@route-comfort/"))
      ? "@route-comfort/* is in dependencies"
      : null,
  ],
];

const LICENCE_FILE = "dist/THIRD_PARTY_LICENSES";

const checkFiles = (root) => [
  ...["dist/index.js", LICENCE_FILE, "public/index.html", "public/app.js", "data/sailboats.json"].map((file) => [
    `${file} is packed`,
    existsSync(join(root, file)) ? null : `${file} is missing`,
  ]),
  ...[
    ["suncalc", /suncalc[\s\S]*Copyright \(c\) 2014, Vladimir Agafonkin/],
    ["preact", /preact[\s\S]*Copyright \(c\) 2015-present Jason Miller/],
  ].map(([library, notice]) => [
    `${LICENCE_FILE} names ${library} and carries its notice`,
    notice.test(existsSync(join(root, LICENCE_FILE)) ? readFileSync(join(root, LICENCE_FILE), "utf8") : "")
      ? null
      : `${LICENCE_FILE} is missing or does not name ${library} with its copyright notice`,
  ]),
];

/** Loads the packed plugin in a directory with no node_modules, and reads the boat models from the packed data. */
const checkRuntime = (root, scratch) => {
  try {
    return runtimeChecks(root, scratch);
  } catch (e) {
    const detail = e instanceof Error ? `${e.message}\n${String(e.stderr ?? "")}` : String(e);
    return [
      [
        "the packed plugin loads with no node_modules and finds its models",
        detail.split("\n").find((l) => /^Error/.test(l)) ?? detail.slice(0, 300),
      ],
    ];
  }
};

const runtimeChecks = (root, scratch) => {
  const bundle = join(scratch, "boat.cjs");
  const built = buildSync({
    entryPoints: [boatSource],
    bundle: true,
    platform: "node",
    format: "cjs",
    conditions: ["source"],
    write: false,
  });
  writeFileSync(bundle, built.outputFiles[0].text);
  const { loadBoatModels } = createRequire(import.meta.url)(bundle);
  const models = loadBoatModels(JSON.parse(readFileSync(join(root, "data", "sailboats.json"), "utf8")));

  const probe = `
    const mod = require("./package/dist/index.js");
    const plugin = typeof mod.default === "function" ? mod.default({}) : undefined;
    const names = plugin?.schema?.properties?.boat?.properties?.model?.enum ?? [];
    process.stdout.write(
      JSON.stringify({
        factory: typeof mod.default,
        routePoints: typeof mod.routePoints,
        pluginId: mod.PLUGIN_ID,
        id: plugin?.id,
        models: names.length,
      }),
    );
  `;
  // NODE_PATH is cleared so a developer's own module path cannot hide a dependency the bundle failed to include.
  const loaded = ((out) => JSON.parse(out))(run(process.execPath, ["-e", probe], scratch, { ...process.env, NODE_PATH: "" }));
  return [
    [
      "the packed plugin loads with no node_modules and exports a plugin factory as default",
      loaded.factory === "function" ? null : `default export is ${loaded.factory}, no factory`,
    ],
    ["the packed plugin exports routePoints", loaded.routePoints === "function" ? null : `routePoints export is ${loaded.routePoints}`],
    ["the packed plugin exports PLUGIN_ID", loaded.pluginId === "signalk-route-comfort" ? null : `PLUGIN_ID is ${String(loaded.pluginId)}`],
    [
      "the plugin built from the packed bundle has the plugin id",
      loaded.id === "signalk-route-comfort" ? null : `id is ${String(loaded.id)}`,
    ],
    ["loadBoatModels returns a non-empty list from the packed data", models.names.length > 0 ? null : "the packed model list is empty"],
    [
      "the bundle finds the same models from its own data path",
      loaded.models === models.names.length ? null : `the plugin offers ${loaded.models} models, the data holds ${models.names.length}`,
    ],
  ];
};

const packagesDir = join(appDir, "..", "..", "packages");
/** What a library tarball must also hold, beyond its built entry point, its manifest and its licence. */
const LIBRARY_EXTRA_FILES = { boat: ["dist/signalk/index.js", "data/sailboats.json", "data/LICENSE"] };
const SOURCE_FOLDERS = ["src/", "test/", "scripts/"];

/** Packs one library and checks the tarball holds its built code and none of its sources, tests or build cache. */
const checkLibrary = (name, scratch) => {
  const out = join(scratch, `lib-${name}`);
  mkdirSync(out);
  run("pnpm", ["pack", "--pack-destination", out], join(packagesDir, name));
  const tarball = readdirSync(out).find((f) => f.endsWith(".tgz"));
  const entries = run("tar", ["-tzf", join(out, tarball)], out)
    .split("\n")
    .map((entry) => entry.replace(/^package\//, ""))
    .filter((entry) => entry !== "");
  const unpacked = join(out, "unpacked");
  mkdirSync(unpacked);
  run("tar", ["-xzf", join(out, tarball), "-C", unpacked], out);
  const manifest = readFileSync(join(unpacked, "package", "package.json"), "utf8");
  return [
    ...["dist/index.js", "dist/index.d.ts", "package.json", "LICENSE", ...(LIBRARY_EXTRA_FILES[name] ?? [])].map((file) => [
      `@route-comfort/${name}: ${file} is packed`,
      entries.includes(file) ? null : `${file} is missing from the tarball`,
    ]),
    [
      `@route-comfort/${name}: no sources, tests, scripts or build cache are packed`,
      ((extra) => (extra.length === 0 ? null : `packed: ${extra.join(", ")}`))(
        entries.filter((entry) => SOURCE_FOLDERS.some((folder) => entry.startsWith(folder)) || entry.endsWith(".tsbuildinfo")),
      ),
    ],
    [
      `@route-comfort/${name}: package.json has no workspace: specifier`,
      manifest.includes("workspace:") ? "a workspace: specifier is packed" : null,
    ],
  ];
};

const checkLibraries = (scratch) => readdirSync(packagesDir).flatMap((name) => checkLibrary(name, scratch));

const scratch = mkdtempSync(join(tmpdir(), "route-comfort-pack-"));
const results = (() => {
  try {
    const packed = run("pnpm", ["pack", "--pack-destination", scratch], appDir);
    const tarball = readdirSync(scratch).find((f) => f.endsWith(".tgz"));
    if (tarball === undefined) throw new Error(`pnpm pack made no tarball:\n${packed}`);
    run("tar", ["-xzf", join(scratch, tarball), "-C", scratch], scratch);
    const root = join(scratch, "package");
    return [
      ...checkManifest(JSON.parse(readFileSync(join(root, "package.json"), "utf8"))),
      ...checkFiles(root),
      ...checkRuntime(root, scratch),
      ...checkLibraries(scratch),
    ];
  } catch (e) {
    return [["the pack could be checked", e instanceof Error ? `${e.message}\n${String(e.stderr ?? "")}` : String(e)]];
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
})();

results.forEach(([label, problem]) => {
  console.log(`${problem === null ? "ok  " : "FAIL"} ${label}${problem === null ? "" : `: ${problem}`}`);
});
process.exitCode = results.some(([, problem]) => problem !== null) ? 1 : 0;
