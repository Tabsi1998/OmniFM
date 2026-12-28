// ESLint for the bot, the scripts, the tests and the React frontend (#209).
// The debt list ("eslint" in scripts/ci-baseline.json) is empty since #297:
// `npm run lint` (scripts/check-lint.mjs) fails on every finding. A place that
// is right on purpose gets an eslint-disable comment with the reason.
import js from "@eslint/js";
import globals from "globals";
import nodePlugin from "eslint-plugin-n";
import promisePlugin from "eslint-plugin-promise";
import reactHooks from "eslint-plugin-react-hooks";

const sharedRules = {
  "no-unused-vars": ["error", {
    args: "after-used",
    argsIgnorePattern: "^_",
    caughtErrors: "none",
    ignoreRestSiblings: true,
  }],
  "no-empty": ["error", { allowEmptyCatch: true }],
  "no-constant-condition": ["error", { checkLoops: false }],
  // The code already marks intended sequential awaits with a disable comment.
  "no-await-in-loop": "error",
};

export default [
  {
    ignores: [
      "**/node_modules/**",
      "frontend/build/**",
      "frontend/dist/**",
      "frontend/vite.config.js",
      "backend/**",
      ".local-testing/**",
      "logs/**",
      "runtime-data/**",
      "test_reports/**",
      "coverage/**",
    ],
  },
  js.configs.recommended,
  {
    files: ["src/**/*.{js,mjs}", "scripts/**/*.{js,mjs}", "test/**/*.{js,mjs}", "eslint.config.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.node },
    },
    plugins: { n: nodePlugin, promise: promisePlugin },
    rules: {
      ...sharedRules,
      "n/no-deprecated-api": "error",
      "n/no-missing-import": "error",
      "n/no-process-exit": "off",
      "promise/no-new-statics": "error",
      "promise/no-return-wrap": "error",
      "promise/param-names": "error",
      "promise/valid-params": "error",
    },
  },
  {
    // vendor/node-pre-gyp-tar (#618): a CommonJS package npm links in.
    files: ["vendor/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: { ...globals.node },
    },
    rules: sharedRules,
  },
  {
    // The service worker (#305): a classic script in the worker's scope; the
    // `module` check at its end only serves the tests.
    files: ["frontend/public/sw.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "script",
      globals: { ...globals.serviceworker, module: "readonly" },
    },
    rules: sharedRules,
  },
  {
    files: ["frontend/src/**/*.{js,jsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...sharedRules,
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
];
