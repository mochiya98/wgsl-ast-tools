import { defineConfig } from "rolldown";

const banner = "/*! wgsl-ast-tools - MIT license */";

export default defineConfig({
  input: "src/index.ts",
  platform: "neutral",
  treeshake: true,
  output: [
    {
      dir: "dist/es",
      format: "es",
      preserveModules: true,
      preserveModulesRoot: "src",
      banner,
      sourcemap: true
    },
    {
      file: "dist/index.cjs",
      format: "cjs",
      exports: "named",
      banner,
      sourcemap: true
    },
    {
      file: "dist/index.umd.js",
      format: "umd",
      name: "WgslAstTools",
      exports: "named",
      banner,
      sourcemap: true
    }
  ]
});
