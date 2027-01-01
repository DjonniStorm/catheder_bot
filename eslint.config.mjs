import js from "@eslint/js";
import svelte from "eslint-plugin-svelte";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

import noAsyncInterval from "./tools/eslint/no-async-interval.mjs";
import preferTsPattern from "./tools/eslint/prefer-ts-pattern.mjs";

const sourceFiles = ["apps/**/*.{ts,svelte}", "packages/**/*.ts"];
const restrictedImports = (apps) => ({
  patterns: apps.map((app) => ({
    group: [`@catheder/${app}`, `@catheder/${app}/**`, `**/${app}/src`, `**/${app}/src/**`],
    message: `Use the HTTP interface of apps/${app}.`,
  })),
});

export default defineConfig(
  globalIgnores(["**/dist/", ".bun-cache/", ".agents/skills/shadcn-svelte/"]),
  js.configs.recommended,
  {
    linterOptions: {
      noInlineConfig: true,
    },
  },
  {
    files: sourceFiles,
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        extraFileExtensions: [".svelte"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: false }],
      "@typescript-eslint/no-unsafe-type-assertion": "error",
      "@typescript-eslint/strict-boolean-expressions": ["error", { allowNullableNumber: false }],
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        { considerDefaultExhaustiveForUnions: false },
      ],
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/consistent-type-exports": "error",
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "@typescript-eslint/no-shadow": "error",
      "no-shadow": "off",
      "prefer-const": "error",
      "func-style": ["error", "expression"],
      "prefer-arrow-callback": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector: "VariableDeclarator > FunctionExpression.init[generator=false]",
          message: "Use a const arrow function for a function binding.",
        },
      ],
      "arrow-body-style": ["error", "as-needed"],
      curly: ["error", "all"],
      eqeqeq: "error",
      "no-param-reassign": "error",
      "no-return-assign": ["error", "always"],
      "no-fallthrough": "error",
      complexity: ["error", 10],
      "max-depth": ["error", 3],
      "max-params": ["error", 4],
      "local/prefer-ts-pattern": ["error", { minimumBranches: 2 }],
    },
    plugins: {
      local: {
        rules: {
          "no-async-interval": noAsyncInterval,
          "prefer-ts-pattern": preferTsPattern,
        },
      },
    },
  },
  svelte.configs.recommended,
  {
    files: ["**/*.svelte"],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
    rules: {
      "svelte/no-at-html-tags": "error",
      "svelte/require-each-key": "error",
      "svelte/valid-compile": "error",
    },
  },
  {
    files: ["apps/web/src/**/*.{ts,svelte}"],
    languageOptions: { globals: globals.browser },
    rules: {
      "no-restricted-imports": ["error", restrictedImports(["api", "poller"])],
    },
  },
  {
    files: ["apps/poller/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", restrictedImports(["api"])],
      "local/no-async-interval": "error",
    },
  },
  {
    files: ["apps/**/*.svelte"],
    ...tseslint.configs.disableTypeChecked,
    rules: {
      ...tseslint.configs.disableTypeChecked.rules,
      "prefer-const": "off",
    },
  },
  {
    files: ["apps/**/*.svelte.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
);
