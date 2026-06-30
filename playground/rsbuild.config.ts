import { defineConfig, RsbuildPlugin } from "@rsbuild/core";
import { pluginHtmlMinifierTerser } from "rsbuild-plugin-html-minifier-terser";

const isDev = process.env.NODE_ENV === "development";

const pluginFinalizeHtml = (): RsbuildPlugin => {
  return {
    name: "finalize-html",
    setup: (api) => {
      api.modifyHTML((html) =>
        html
          .replace(/<link [^>]*?href="[^"]*?css\/styles\.css"[^>]*?>/, "")
          .replace(
            /<script [^>]*?src="[^"]*?js\/main\.js"[^>]*?><\/script>/,
            "",
          ),
      );
    },
  };
};

export default defineConfig({
  source: {
    entry: { index: "./playground/bundle-entry.ts" },
  },
  html: {
    template: "./playground/index.html",
    scriptLoading: "blocking",
    inject: "body",
  },
  output: {
    legalComments: "none",
    distPath: {
      root: "dist/playground",
    },
    inlineScripts: true,
    inlineStyles: true,
    minify: {
      css: true,
      js: true,
    },
  },
  tools: {
    rspack: {
      optimization: {
        sideEffects: false,
      },
    },
    swc: {
      jsc: {
        target: "esnext",
      },
    },
  },
  plugins: isDev
    ? [pluginFinalizeHtml()]
    : [pluginFinalizeHtml(), pluginHtmlMinifierTerser()],
});
