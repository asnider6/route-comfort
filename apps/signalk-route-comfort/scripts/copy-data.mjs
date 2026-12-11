// Temporary: copies the boat package's model list and its licence into data/, where src/index.ts still reads them.
// The copy is git-ignored. Remove this script, the copy-data calls and the ignore line when the app bundles the list itself.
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
