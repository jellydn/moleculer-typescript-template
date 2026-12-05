// ESLint runs only the oracle rules here; Biome stays the repository's linter.
// `pnpm lint:oracles` lints the oracle files and the production services.
import oracles from "@tanstack/eslint-plugin-oracles";
import tsParser from "@typescript-eslint/parser";

export default [
    { files: ["**/*oracle*.ts", "services/**/*.ts"], languageOptions: { parser: tsParser } },
    oracles.configs.recommended,
    oracles.configs.production,
    // Production lives in services/, not src/, so the probe rule needs this glob too.
    {
        files: ["services/**/*.ts"],
        plugins: { oracle: oracles },
        rules: { "oracle/probe-form": "error", "oracle/no-oracle-disable": "error" },
    },
];
