// @ts-check
import prettier from "eslint-config-prettier";
import functional from "eslint-plugin-functional";
import { defineConfig } from "eslint/config";
import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";
import tseslint from "typescript-eslint";

const CLOCK = "Pure code must not read the clock: pass time in as an argument.";
// Source that stays pure: no Signal K, no I/O, no clock, no timers. Each pure package adds its src here; edges (the plugin layer, the open-meteo package,
// the boat package's Signal K entry) do not.
const PURE_SOURCE = [
  "apps/*/src/core/**/*.ts",
  "packages/kernel/src/**/*.ts",
  "packages/route-timing/src/**/*.ts",
  "packages/boat/src/**/*.ts",
  "packages/sea-state/src/**/*.ts",
  "packages/sail-plan/src/**/*.ts",
];
const EDGE_IN_PURE_PACKAGE = ["packages/boat/src/signalk/**"];
const SWITCH = { selector: "SwitchStatement", message: "Prefer a lookup table or a chain of expressions." };
const FOR_IN = { selector: "ForInStatement", message: "Prefer Object.entries/keys with map, filter and reduce." };
const tsconfigRootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig(
  { ignores: ["**/dist/", "**/.tsc/", "coverage/", "**/public/app.js", "**/node_modules/", ".*/"] },
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ["eslint.config.mjs", "vitest.config.mts", "apps/*/scripts/*.mjs"],
          defaultProject: "tsconfig.tools.json",
        },
        tsconfigRootDir,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
    },
  },
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
  {
    // House style: declarative, functional, immutable. All errors: edges may disable a rule on one line with a reason, src/core never.
    files: ["apps/*/src/**/*.ts", "apps/*/web/**/*.{ts,tsx}", "packages/*/src/**/*.ts"],
    plugins: { functional },
    rules: {
      eqeqeq: ["error", "always"],
      "no-var": "error",
      "prefer-const": "error",
      "no-param-reassign": "error",
      "functional/no-let": "error",
      "functional/immutable-data": ["error", { ignoreImmediateMutation: true, ignoreAccessorPattern: ["**.current"] }],
      "functional/no-classes": "error",
      "functional/no-this-expressions": "error",
      "functional/no-loop-statements": "error",
      "no-restricted-syntax": ["error", FOR_IN, SWITCH],
      "no-nested-ternary": "error",
      "no-else-return": "error",
      "max-depth": ["error", 3],
      "max-params": ["error", 4],
    },
  },
  {
    // JSX event handlers: `onClick={() => onSelect(id)}` is the idiomatic React/Preact form.
    files: ["apps/*/web/**/*.tsx", "apps/*/test/web/**/*.tsx", "packages/*/test/**/*.tsx"],
    rules: { "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }] },
  },
  {
    // Pure source stays pure. Time is passed in. test/lint/corePurity.test.ts checks this rule against known escape routes.
    files: PURE_SOURCE,
    ignores: EDGE_IN_PURE_PACKAGE,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["@signalk/*"], message: "Pure code must not depend on Signal K." },
            {
              group: ["node:*", ...builtinModules, ...builtinModules.map((m) => `${m}/*`)],
              message: "Pure code must not do I/O.",
            },
            {
              group: ["@route-comfort/open-meteo", "@route-comfort/open-meteo/*", "@route-comfort/boat/signalk"],
              message: "Pure code must not import an edge package.",
            },
            { regex: "^(\\.\\./)+(plugin|index)(/|$)", message: "Pure code must not import outer layers." },
            { regex: "(^|/)src/(plugin|index)(/|$)", message: "Pure code must not import outer layers." },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "MemberExpression[object.name='Date'][property.name='now']", message: CLOCK },
        { selector: "MemberExpression[object.name='Date'][property.value='now']", message: CLOCK },
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: CLOCK },
        { selector: "CallExpression[callee.name='Date']", message: CLOCK },
        { selector: "ImportExpression", message: "Pure code must not load modules dynamically." },
        { selector: "MemberExpression[object.name='globalThis']", message: "Pure code must not reach for globals." },
        FOR_IN,
        SWITCH,
      ],
      "no-restricted-globals": [
        "error",
        ...["fetch", "XMLHttpRequest", "WebSocket"].map((name) => ({ name, message: "Pure code must not touch the network." })),
        ...["process", "performance", "require"].map((name) => ({ name, message: "Pure code must not touch the runtime." })),
        ...["setTimeout", "setInterval", "setImmediate"].map((name) => ({ name, message: "Pure code must not use timers." })),
      ],
    },
  },
  {
    // Tests may mutate fixtures and repeat themselves.
    files: ["apps/*/test/**/*.{ts,tsx}", "packages/*/test/**/*.{ts,tsx}"],
    rules: {
      "functional/no-let": "off",
      "functional/immutable-data": "off",
      "functional/no-classes": "off",
      "functional/no-this-expressions": "off",
      "functional/no-loop-statements": "off",
      "no-restricted-syntax": "off",
      "no-nested-ternary": "off",
      "max-params": "off",
      "max-depth": "off",
    },
  },
  {
    // Build scripts are plain untyped JavaScript run by Node: there are no types for these rules to check against.
    files: ["apps/*/scripts/*.mjs"],
    rules: {
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-return": "off",
    },
  },
  prettier,
);
