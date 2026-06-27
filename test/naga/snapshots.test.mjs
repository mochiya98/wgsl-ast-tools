import test, { describe } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { encode, minify, parse } from "../../test-utils/helpers.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

describe("port Naga WGSL snapshot input fixtures", () => {
  const dir = join(__dirname, "snapshots");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".wgsl"))
    .sort();

  for (const file of files) {
    test(file, () => {
      const source = readFileSync(join(dir, file), "utf8");
      const ast = parse(source);
      parse(encode(ast));
      parse(minify(ast).code);
    });
  }
});
