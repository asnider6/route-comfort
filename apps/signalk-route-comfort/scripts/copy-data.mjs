// Copies what the bundled plugin ships beside its code. The copies are build products and git ignores them.
//  - data/: the boat package's model list and its licence, which dist/index.js reads at runtime (it looks in ../data).
//  - dist/THIRD_PARTY_LICENSES: the notice of each library inlined into dist/index.js whose licence requires it to travel
//    with the binary form (the bundler drops the notice from the bundled code).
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

/** The licence file of a library that a workspace package depends on, found the way that package resolves it. */
const licenceOf = (library, fromPackage) => {
  const manifest = createRequire(join(packages, fromPackage, "package.json")).resolve(`${library}/package.json`);
  return readFileSync(join(dirname(manifest), "LICENSE"), "utf8").trim();
};

mkdirSync(join(root, "dist"), { recursive: true });
writeFileSync(
  join(root, "dist", "THIRD_PARTY_LICENSES"),
  `This plugin's bundle (index.js) includes the following third-party code.\n\nsuncalc (BSD-2-Clause)\n\n${licenceOf("suncalc", "route-timing")}\n`,
);
