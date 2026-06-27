# wgsl-ast-tools

WGSL AST decoder/encoder based on [`naga - Pure Go Shader Compiler`](https://github.com/gogpu/naga) and minifier

## Features

- Implemented entirely with no native dependencies
- Supports partial minification, so chunks split by template strings can be minified separately

## Playground

Try it: [wgsl-ast-tools Playground](https://mochiya98.github.io/wgsl-ast-tools/playground/)

## Usage

Install and import the package. All public APIs are exported from the package root.

```ts
import { parse, encode, tokenize, minify, minifyTokens, walkModule } from "wgsl-ast-tools";
```

### Parsing

`parse(source)` converts WGSL source text into an AST.

```ts
const source = `
  @fragment
  fn main(@location(0) color: vec4<f32>) -> @location(0) vec4<f32> {
    return color;
  }
`;

const ast = parse(source);
// ast is a Module node containing declarations, functions, etc.
```

### Encoding

`encode(ast, options?)` converts an AST back to WGSL text.

```ts
const formatted = encode(ast);
// Pretty-printed by default

const minified = encode(ast, { minify: true });
// Single-line minified output
```

`EncodeOptions`:

- `minify` — emit compact code without whitespace
- `indent` — indentation string used when `minify` is false (default: two spaces)
- `preserveParens` — keep explicit parentheses in the output

### Tokenizing

`tokenize(source)` splits WGSL source into lexical tokens.

```ts
const tokens = tokenize("fn main() {}");
for (const token of tokens) {
  console.log(token.kind, token.lexeme);
}
```

### Minifying

`minify(input, options?)` returns a `MinifyResult` with the minified code and metadata.

```ts
const result = minify(source, {
  renameLocals: true,
  removeRedundantParens: true,
  normalizeLiterals: true,
  foldConstants: true,
  fallbackToTokenMinify: true,
});

console.log(result.code);
console.log(result.plan); // renames, removed parens, normalized literals, folded constants
console.log(result.mode); // "ast" or "tokens"
```

`MinifyOptions`:

- `renameLocals` — shorten function parameters and local variable names
- `removeRedundantParens` — drop unnecessary parentheses
- `normalizeLiterals` — shorten numeric literal spellings
- `foldConstants` — fold literal-only integer and boolean expressions
- `fallbackToTokenMinify` — fall back to token-based minification when parsing fails

When the input is a partial snippet (for example, a shader chunk inside a template string), `minify` still attempts to minify parseable fragments. For token-only minification, use `minifyTokens`.

```ts
const chunk = "  let  x  =  1  +  2 ;  ";
const code = minifyTokens(chunk);
// => "let x=1+2;"
```

### Walking the AST

`walkModule`, `walkDecl`, `walkStmt`, `walkExpr`, and `walkType` traverse the AST with visitor callbacks.

```ts
import { walkModule } from "wgsl-ast-tools";

walkModule(ast, {
  enterDecl(decl) {
    if (decl.kind === "FunctionDecl") {
      console.log("function", decl.name);
    }
  },
  leaveExpr(expr) {
    // transform or inspect expressions
  },
});
```

Each visitor method can return a replacement node of the same kind. Return `void` to leave the node unchanged.

## LICENSE

MIT License.
