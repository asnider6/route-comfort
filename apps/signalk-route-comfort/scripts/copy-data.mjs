// Copies the boat package's model list and its licence into data/, which the bundled plugin reads at runtime
// (dist/index.js looks in ../data) and the package publishes. The copy is a build product and git ignores it.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "..", "..", "packages", "boat", "data");
const to = join(root, "data");
mkdirSync(to, { recursive: true });
["sailboats.json", "LICENSE"].forEach((file) => {
  copyFileSync(join(from, file), join(to, file));
});
