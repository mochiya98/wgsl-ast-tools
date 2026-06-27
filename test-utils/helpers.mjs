import { encode, minify, parse } from "../dist/es/index.js";

export { encode, minify, parse };

export function reparses(source, options) {
  const out = minify(source, options).code;
  parse(out);
  return out;
}

export function assertSourceRoundTrips(source) {
  const ast = parse(source);
  parse(encode(ast));
  parse(minify(ast).code);
  return ast;
}

export function assertAllSourcesRoundTrip(fixtures) {
  for (const [name, source] of fixtures) {
    try {
      assertSourceRoundTrips(source);
    } catch (err) {
      err.message = `${name}: ${err.message}`;
      throw err;
    }
  }
}
