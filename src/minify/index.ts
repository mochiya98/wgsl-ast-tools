import {
  cloneModulePreservingReferences,
  emptyModule,
  type Module,
} from "../ast.js";
import { encode } from "../encode.js";
import { tokenize, type Token } from "../lexer.js";
import { parse } from "../parser/index.js";
import { applyMinify } from "./apply.js";
import { errorMessage } from "./plan.js";
import { minifyTokenFallback } from "./tokens.js";
import type {
  MinifyOptions,
  MinifyPlan,
  MinifyResult,
  MinifyTokenInfo,
} from "./types.js";

/**
 * Minify WGSL source or a parsed AST.
 *
 * @param input - WGSL source string or parsed {@link Module}.
 * @param options - Minification options.
 * @returns A {@link MinifyResult} containing the minified code and metadata.
 */
export function minify(
  input: string | Module,
  options: MinifyOptions = {},
): MinifyResult {
  if (typeof input !== "string") return minifyParsedModule(input, options);

  try {
    const ast = parse(input);
    const forceUseFallback =
      (options.fallbackToTokenMinify ?? false) &&
      isStartsWithStmtSeparator(input, ast);
    if (forceUseFallback) {
      throw new Error(
        "Input starts with a statement separator; falling back to token-based minification.",
      );
    }
    return minifyParsedModule(ast, options, input);
  } catch (err) {
    if (!(options.fallbackToTokenMinify ?? false)) throw err;
    const fallback = minifyTokenFallback(input, options);
    return {
      code: fallback.code,
      ast: emptyModule(),
      plan: fallback.plan,
      mode: "tokens",
      tokens: fallback.tokens,
      fallback: { reason: "parse-error", message: errorMessage(err) },
    };
  }
}

function isStartsWithStmtSeparator(input: string, ast: Module): boolean {
  if (ast.declarations.length === 0) return true;
  const first = tokenize(input).find((token) => token.kind !== "eof");
  return first?.lexeme === ";";
}

function minifyParsedModule(
  input: Module,
  options: MinifyOptions,
  sourceCode?: string,
): MinifyResult {
  const { ast, plan } = prepareMinifiedModule(input, options);
  const preserveParens = !(options.removeRedundantParens ?? true);
  const code = encode(ast, { minify: true, preserveParens }).trim();
  const beforeCode = sourceCode ?? encode(input).trim();
  return {
    code,
    ast,
    plan,
    mode: "ast",
    tokens: tokenInfo(beforeCode, code),
  };
}

function tokenInfo(beforeCode: string, afterCode: string): MinifyTokenInfo {
  return {
    before: tokensWithoutEof(beforeCode),
    after: tokensWithoutEof(afterCode),
  };
}

function tokensWithoutEof(source: string): Token[] {
  try {
    return tokenize(source).filter((token) => token.kind !== "eof");
  } catch {
    return [];
  }
}

function prepareMinifiedModule(
  input: Module,
  options: MinifyOptions,
): { ast: Module; plan: MinifyPlan } {
  const ast = cloneModulePreservingReferences(input);
  const plan = applyMinify(ast, options);
  return { ast, plan };
}

/**
 * Compute a minification plan without generating code.
 *
 * @param input - WGSL source string or parsed {@link Module}.
 * @param options - Minification options.
 * @returns The {@link MinifyPlan} that would be applied.
 */
export function collectMinifyPlan(
  input: string | Module,
  options: MinifyOptions = {},
): MinifyPlan {
  return prepareMinifiedModule(
    typeof input === "string" ? parse(input) : input,
    options,
  ).plan;
}
