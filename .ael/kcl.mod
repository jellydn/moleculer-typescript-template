[package]
name = "moleculer_typescript_template"
edition = "v0.13.3"
version = "0.1.0"

[dependencies]
ael = { path = ".gen/ael" }
packs = { path = ".gen/packs" }

[ael]
ignore = ["eslint.config.mjs", "vite.config.ts"]
