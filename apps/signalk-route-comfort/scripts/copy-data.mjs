// Copies what the bundled plugin ships beside its code. The copies are build products and git ignores them.
//  - data/: the boat package's model list and its licence, which dist/index.js reads at runtime (it looks in ../data).
//  - dist/THIRD_PARTY_LICENSES: the notice of each library inlined into dist/index.js (the server) or public/app.js (the web app)
//    whose licence requires it to travel with the binary form (the bundlers drop the notices from the bundled code).
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const packages = join(root, "..", "..", "packages");
const to = join(root, "data");
mkdirSync(to, { recursive: true });
["sailboats.json", "LICENSE"].forEach((file) => {
  copyFileSync(join(packages, "boat", "data", file), join(to, file));
});

/** The licence file of a library, found the way the package in `fromDir` resolves it. */
const licenceOf = (library, fromDir) => {
  const manifest = createRequire(join(fromDir, "package.json")).resolve(`${library}/package.json`);
  return readFileSync(join(dirname(manifest), "LICENSE"), "utf8").trim();
};

/** Each bundled library: its name, licence, the bundle it is in and where it resolves from. */
const BUNDLED = [
  { library: "suncalc", licence: "BSD-2-Clause", bundle: "index.js", fromDir: join(packages, "route-timing") },
  { library: "preact", licence: "MIT", bundle: "app.js", fromDir: root },
];

mkdirSync(join(root, "dist"), { recursive: true });
writeFileSync(
  join(root, "dist", "THIRD_PARTY_LICENSES"),
  `This plugin's bundles (dist/index.js and public/app.js) include the following third-party code.\n\n${BUNDLED.map(
    ({ library, licence, bundle, fromDir }) => `${library} (${licence}), in ${bundle}\n\n${licenceOf(library, fromDir)}\n`,
  ).join("\n")}`,
);
