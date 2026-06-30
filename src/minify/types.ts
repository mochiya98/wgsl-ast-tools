import type { Module } from "../ast.js";
import type { Token } from "../lexer.js";

/** Options controlling {@link minify} behavior. */
export interface MinifyOptions {
  /** Rename function parameters and local var/let/const bindings. */
  renameLocals?: boolean;
  /** Remove explicit parenthesized expression nodes and rely on precedence-aware encoding. */
  removeRedundantParens?: boolean;
  /** Shorten numeric literal spellings without changing their value or suffix. */
  normalizeLiterals?: boolean;
  /** Fold conservative literal-only integer and boolean constant expressions. */
  foldConstants?: boolean;
  /** Remove compile-time assertions and declarations/local bindings proven unreachable after other minify transforms. */
  removeUnused?: boolean;
  /** Preserve unused top-level declarations. */
  keepTopLevelUnused?: boolean;
  /** When parsing fails, minify the token stream by removing trivia only. */
  fallbackToTokenMinify?: boolean;
}

/** Describes a single local variable rename performed during minification. */
export interface RenameDecision {
  scope: "function" | "block";
  functionName: string;
  from: string;
  to: string;
}

/** Metadata describing the transformations applied by the minifier. */
export interface MinifyPlan {
  renames: RenameDecision[];
  removedRedundantParens: number;
  normalizedLiterals: number;
  foldedConstants: number;
  removedUnused: number;
}

/** Result mode: AST-based minification or token-based fallback. */
export type MinifyMode = "ast" | "tokens";

/** Information describing why token-based fallback was used. */
export interface TokenFallbackInfo {
  reason: "parse-error";
  message: string;
}

/** Token counts before and after minification. */
export interface MinifyTokenInfo {
  /** Tokens from the source before minification. Trivia is not included. */
  before: Token[];
  /** Tokens from the generated code after minification. Trivia is not included. */
  after: Token[];
}

/** Result returned by {@link minify}. */
export interface MinifyResult {
  code: string;
  ast: Module;
  plan: MinifyPlan;
  mode: MinifyMode;
  tokens: MinifyTokenInfo;
  fallback?: TokenFallbackInfo;
}
