import { cloneModulePreservingReferences, type Module, type Position } from "../ast.js";
import { encode } from "../encode.js";
import { tokenize, type Token } from "../lexer.js";
import { parse } from "../parser/index.js";
import { applyMinify, addMinifyPlan } from "./apply.js";
import { emptyMinifyPlan } from "./plan.js";
import type { MinifyOptions, MinifyPlan, MinifyTokenInfo } from "./types.js";

export interface TokenMinifyFallbackResult {
  code: string;
  plan: MinifyPlan;
  tokens: MinifyTokenInfo;
}

/**
 * Minify a WGSL source fragment by removing trivia and minifying parseable pieces.
 *
 * This is useful for partial snippets, such as shader chunks inside template strings,
 * where a full parse may fail.
 *
 * @param input - WGSL source fragment.
 * @param options - Minification options.
 * @returns The minified source fragment.
 */
export function minifyTokens(input: string, options: MinifyOptions = {}): string {
  return minifyTokenFallback(input, options).code;
}

export function minifyCompleteTokenSource(input: string, options: MinifyOptions = {}): string {
  return minifyTokenFallback(input, options, { preserveLeadingBoundary: false, preserveTrailingBoundary: false }).code;
}

export function minifyTokenFallback(
  input: string,
  options: MinifyOptions = {},
  boundary: { preserveLeadingBoundary: boolean; preserveTrailingBoundary: boolean } = {
    preserveLeadingBoundary: true,
    preserveTrailingBoundary: true,
  },
): TokenMinifyFallbackResult {
  const plan = emptyMinifyPlan();
  const code = minifyFallbackSource(input, options, plan, boundary);
  return {
    code,
    plan,
    tokens: {
      before: collectFallbackTokens(input),
      after: collectFallbackTokens(code),
    },
  };
}

function minifyFallbackSource(
  input: string,
  options: MinifyOptions,
  plan: MinifyPlan,
  boundary: TokenBoundaryOptions,
): string {
  const parts = fallbackCommentParts(input);
  if (parts.length === 1 && parts[0]?.kind === "code") return minifyFallbackSegment(input, options, plan, boundary);

  let out = "";
  for (const part of parts) {
    const source = input.slice(part.start, part.end);
    out += part.kind === "code" ? minifyFallbackSegment(source, options, plan, boundary) : source;
  }
  return out;
}

function minifyFallbackSegment(
  input: string,
  options: MinifyOptions,
  plan: MinifyPlan,
  boundary: TokenBoundaryOptions,
): string {
  if (input.length === 0) return "";
  const transformed = transformParseableFragments(input, options, plan, boundary);
  return minifyTokenStream(transformed, input, boundary);
}

function collectFallbackTokens(input: string): Token[] {
  const lineStarts = sourceLineStarts(input);
  const tokens: Token[] = [];

  for (const part of fallbackCommentParts(input)) {
    if (part.kind !== "code") continue;
    const source = input.slice(part.start, part.end);
    try {
      for (const token of tokenize(source)) {
        if (token.kind === "eof") continue;
        tokens.push(shiftToken(token, part.start, lineStarts));
      }
    } catch {
      // Fallback mode can preserve incomplete comment edges or other invalid
      // fragments. Keep any tokens already recovered instead of making the
      // whole minification result unusable for consumers such as highlighters.
    }
  }

  return tokens;
}

function shiftToken(token: Token, offset: number, lineStarts: number[]): Token {
  return {
    ...token,
    span: {
      start: positionAt(lineStarts, token.span.start.offset + offset),
      end: positionAt(lineStarts, token.span.end.offset + offset),
    },
  };
}

function sourceLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function positionAt(lineStarts: number[], offset: number): Position {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const start = lineStarts[mid]!;
    if (start <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  const lineIndex = Math.max(0, hi);
  const lineStart = lineStarts[lineIndex] ?? 0;
  return { line: lineIndex + 1, column: offset - lineStart + 1, offset };
}

type FallbackCommentPartKind = "code" | "protected";

interface FallbackCommentPart {
  kind: FallbackCommentPartKind;
  start: number;
  end: number;
}

function fallbackCommentParts(input: string): FallbackCommentPart[] {
  const parts: FallbackCommentPart[] = [];
  let codeStart = 0;

  const push = (kind: FallbackCommentPartKind, start: number, end: number): void => {
    if (start < end) parts.push({ kind, start, end });
  };

  for (let i = 0; i < input.length;) {
    if (input.startsWith("//", i)) {
      const end = lineCommentEnd(input, i + 2);
      if (end === input.length) {
        push("code", codeStart, i);
        push("protected", i, input.length);
        return parts;
      }
      i = end;
      continue;
    }

    if (input.startsWith("/*", i)) {
      const end = blockCommentEnd(input, i + 2);
      if (end === undefined) {
        push("code", codeStart, i);
        push("protected", i, input.length);
        return parts;
      }
      i = end;
      continue;
    }

    if (input.startsWith("*/", i)) {
      // A lone block-comment terminator means this fallback chunk may have
      // started inside a block comment. Preserve the whole prefix up to the
      // terminator instead of only preserving the "*/" marker; otherwise
      // comment text before it can be whitespace/comment-minified as code.
      push("protected", codeStart, i + 2);
      i += 2;
      codeStart = i;
      continue;
    }

    i++;
  }

  push("code", codeStart, input.length);
  return parts;
}

function blockCommentEnd(input: string, start: number): number | undefined {
  let depth = 1;
  for (let i = start; i < input.length;) {
    if (input.startsWith("/*", i)) {
      depth++;
      i += 2;
    } else if (input.startsWith("*/", i)) {
      depth--;
      i += 2;
      if (depth === 0) return i;
    } else {
      i++;
    }
  }
  return undefined;
}

function lineCommentEnd(input: string, start: number): number {
  const newline = input.indexOf("\n", start);
  return newline === -1 ? input.length : newline + 1;
}

function transformParseableFragments(
  input: string,
  options: MinifyOptions,
  plan: MinifyPlan,
  boundary: TokenBoundaryOptions,
): string {
  const tokens = tokenize(input).filter((token) => token.kind !== "eof");
  if (tokens.length === 0) return input;

  const context = fallbackFragmentContext(tokens, boundary);
  let out = "";
  let cursor = 0;
  let index = 0;

  while (index < tokens.length) {
    const replacement = tryReplacement(input, tokens, index, options, plan, context);
    if (replacement) {
      out += input.slice(cursor, replacement.startOffset);
      out += replacement.code;
      cursor = replacement.endOffset;
      index = replacement.nextIndex;
      continue;
    }

    const token = tokens[index]!;
    out += input.slice(cursor, token.span.end.offset);
    cursor = token.span.end.offset;
    index++;
  }

  out += input.slice(cursor);
  return out;
}

interface Replacement {
  startOffset: number;
  endOffset: number;
  nextIndex: number;
  code: string;
}

interface TokenBoundaryOptions {
  preserveLeadingBoundary: boolean;
  preserveTrailingBoundary: boolean;
}

interface FallbackFragmentContext {
  firstSemicolon: number;
  lastSemicolon: number;
  boundary: TokenBoundaryOptions;
}

const SEMICOLON_FRAGMENT_CANDIDATES: readonly FragmentCandidate[] = [
  { kind: "module", renameLocals: false },
  { kind: "statement", renameLocals: false },
];

const BRACED_FRAGMENT_CANDIDATES: readonly FragmentCandidate[] = [
  { kind: "module", renameLocals: true },
  { kind: "statement", renameLocals: false },
];

function tryReplacement(
  input: string,
  tokens: Token[],
  startIndex: number,
  options: MinifyOptions,
  plan: MinifyPlan,
  context: FallbackFragmentContext,
): Replacement | undefined {
  if (isStatementSeparator(tokens[startIndex]!)) return undefined;

  return (
    tryBracedReplacement(input, tokens, startIndex, options, plan, context) ??
    trySemicolonReplacement(input, tokens, startIndex, options, plan, context)
  );
}

function trySemicolonReplacement(
  input: string,
  tokens: Token[],
  startIndex: number,
  options: MinifyOptions,
  plan: MinifyPlan,
  context: FallbackFragmentContext,
): Replacement | undefined {
  const endIndex = findCompleteSemicolonEnd(tokens, startIndex);
  return endIndex === undefined
    ? undefined
    : tryRangeReplacement(
        input,
        tokens,
        startIndex,
        endIndex,
        options,
        plan,
        context,
        SEMICOLON_FRAGMENT_CANDIDATES,
      );
}

function tryBracedReplacement(
  input: string,
  tokens: Token[],
  startIndex: number,
  options: MinifyOptions,
  plan: MinifyPlan,
  context: FallbackFragmentContext,
): Replacement | undefined {
  for (const endIndex of findBracedCandidateEnds(tokens, startIndex)) {
    if (isProtectedBoundarySemicolon(tokens[endIndex - 1]!, context)) continue;
    const replacement = tryRangeReplacement(
      input,
      tokens,
      startIndex,
      endIndex,
      options,
      plan,
      context,
      BRACED_FRAGMENT_CANDIDATES,
    );
    if (replacement) return replacement;
  }
  return undefined;
}

function tryRangeReplacement(
  input: string,
  tokens: Token[],
  startIndex: number,
  endIndex: number,
  options: MinifyOptions,
  plan: MinifyPlan,
  context: FallbackFragmentContext,
  candidates: readonly FragmentCandidate[],
): Replacement | undefined {
  const startOffset = tokens[startIndex]!.span.start.offset;
  const endOffset = tokens[endIndex - 1]!.span.end.offset;
  const source = input.slice(startOffset, endOffset);
  const code = minifyFragmentCandidates(
    source,
    options,
    plan,
    canSimplifyParensInFallbackFragment(startOffset, endOffset, context),
    candidates,
  );
  return code === undefined ? undefined : { startOffset, endOffset, nextIndex: endIndex, code };
}

interface FragmentOptions {
  renameLocals: boolean;
  removeRedundantParens: boolean;
}

type FragmentKind = "module" | "statement";

interface FragmentCandidate {
  kind: FragmentKind;
  renameLocals: boolean;
}

function minifyFragmentCandidates(
  source: string,
  options: MinifyOptions,
  plan: MinifyPlan,
  removeRedundantParens: boolean,
  candidates: readonly FragmentCandidate[],
): string | undefined {
  for (const candidate of candidates) {
    const code = minifyFragment(
      source,
      options,
      plan,
      {
        renameLocals: candidate.renameLocals,
        removeRedundantParens,
      },
      candidate.kind,
    );
    if (code !== undefined) return code;
  }
  return undefined;
}

function minifyFragment(
  source: string,
  options: MinifyOptions,
  plan: MinifyPlan,
  fragment: FragmentOptions,
  kind: FragmentKind,
): string | undefined {
  try {
    const ast = cloneModulePreservingReferences(parse(wrapFragmentSource(source, kind)));
    const fragmentPlan = applyMinify(ast, fragmentOptions(options, fragment));
    const encoded = encodeFragmentModule(ast, fragment);
    if (!preservesAst(ast, encoded)) return undefined;
    const code = unwrapEncodedFragment(encoded, kind);
    addMinifyPlan(plan, fragmentPlan);
    return code;
  } catch {
    return undefined;
  }
}

function wrapFragmentSource(source: string, kind: FragmentKind): string {
  return kind === "statement" ? `fn __wgsl_ast_tools_fallback(){${source}}` : source;
}

function unwrapEncodedFragment(encoded: string, kind: FragmentKind): string {
  if (kind === "module") return encoded;
  const bodyStart = encoded.indexOf("{");
  const bodyEnd = encoded.lastIndexOf("}");
  return encoded.slice(bodyStart + 1, bodyEnd);
}

function preservesAst(ast: Module, encoded: string): boolean {
  try {
    return JSON.stringify(stripNonSemanticFields(parse(encoded))) === JSON.stringify(stripNonSemanticFields(ast));
  } catch {
    return false;
  }
}

function stripNonSemanticFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripNonSemanticFields);
  if (value && typeof value === "object") {
    if (isParenExprRecord(value)) return stripNonSemanticFields(value.expr);

    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (key === "span" || key === "spanTokenStart" || key === "spanTokenEnd") continue;
      out[key] = stripNonSemanticFields(child);
    }
    return out;
  }
  return value;
}

function isParenExprRecord(value: object): value is { kind: "ParenExpr"; expr: unknown } {
  return (
    "kind" in value &&
    (value as { kind?: unknown }).kind === "ParenExpr" &&
    "expr" in value
  );
}

function fragmentOptions(options: MinifyOptions, fragment: FragmentOptions): MinifyOptions {
  return {
    ...options,
    renameLocals: fragment.renameLocals && (options.renameLocals ?? true),
    removeRedundantParens: fragment.removeRedundantParens && (options.removeRedundantParens ?? true),
  };
}

function encodeFragmentModule(ast: Module, fragment: FragmentOptions): string {
  return encode(ast, {
    minify: true,
    preserveParens: !fragment.removeRedundantParens,
  }).trim();
}

class DelimiterDepth {
  parens = 0;
  brackets = 0;
  braces = 0;
  sawBrace = false;

  add(lexeme: string): void {
    switch (lexeme) {
      case "(":
        this.parens++;
        break;
      case ")":
        this.parens--;
        break;
      case "[":
        this.brackets++;
        break;
      case "]":
        this.brackets--;
        break;
      case "{":
        this.braces++;
        this.sawBrace = true;
        break;
      case "}":
        this.braces--;
        break;
    }
  }

  get underflow(): boolean {
    return this.parens < 0 || this.brackets < 0 || this.braces < 0;
  }

  get balanced(): boolean {
    return this.parens === 0 && this.brackets === 0 && this.braces === 0;
  }
}

function findCompleteSemicolonEnd(tokens: Token[], startIndex: number): number | undefined {
  const depth = new DelimiterDepth();
  for (let i = startIndex; i < tokens.length; i++) {
    const lexeme = tokens[i]!.lexeme;
    depth.add(lexeme);
    if (depth.underflow) return undefined;
    if (lexeme === ";" && depth.balanced) return i + 1;
  }
  return undefined;
}

function findBracedCandidateEnds(tokens: Token[], startIndex: number): number[] {
  const depth = new DelimiterDepth();
  const ends: number[] = [];

  for (let i = startIndex; i < tokens.length; i++) {
    const lexeme = tokens[i]!.lexeme;
    depth.add(lexeme);

    if (depth.underflow) break;
    if (depth.sawBrace && depth.balanced) ends.push(i + 1);
    if (depth.sawBrace && depth.balanced && lexeme === ";") break;
  }

  return ends.reverse();
}

function fallbackFragmentContext(tokens: Token[], boundary: TokenBoundaryOptions): FallbackFragmentContext {
  const semicolonOffsets = tokens
    .filter(isStatementSeparator)
    .map((token) => token.span.start.offset);
  return {
    firstSemicolon: semicolonOffsets[0] ?? -1,
    lastSemicolon: semicolonOffsets[semicolonOffsets.length - 1] ?? -1,
    boundary,
  };
}

function isStatementSeparator(token: Token): boolean {
  // The parser accepts `;` as an empty module and the encoder emits that empty
  // module as an empty string. In fallback mode, a lone semicolon may be the
  // only separator left between rejected AST fragments, so never rewrite from
  // the semicolon token itself.
  return token.lexeme === ";";
}

function canSimplifyParensInFallbackFragment(
  startOffset: number,
  endOffset: number,
  context: FallbackFragmentContext,
): boolean {
  // Redundant-paren removal is only safe after a previous semicolon has already
  // anchored the token boundary. This keeps the first statement in a chunk
  // conservative while allowing complete semicolon-terminated interior
  // fragments to use the AST minifier normally.
  return (
    context.firstSemicolon >= 0 &&
    context.lastSemicolon > context.firstSemicolon &&
    startOffset > context.firstSemicolon &&
    endOffset <= context.lastSemicolon + 1
  );
}

function isProtectedBoundarySemicolon(token: Token, context: FallbackFragmentContext): boolean {
  if (!isStatementSeparator(token)) return false;
  const offset = token.span.start.offset;
  return (
    (context.boundary.preserveLeadingBoundary && offset === context.firstSemicolon) ||
    (context.boundary.preserveTrailingBoundary && offset === context.lastSemicolon)
  );
}

function minifyTokenStream(
  input: string,
  originalInput: string,
  options: { preserveLeadingBoundary: boolean; preserveTrailingBoundary: boolean },
): string {
  const tokens = tokenize(input).filter((token) => token.kind !== "eof");
  const originalTokens = tokenize(originalInput).filter((token) => token.kind !== "eof");
  if (tokens.length === 0) return originalInput.length > 0 && options.preserveLeadingBoundary ? " " : "";

  let out = "";
  let prev: Token | undefined;
  for (const token of tokens) {
    if (!prev && options.preserveLeadingBoundary && originalTokens[0] && hasLeadingTrivia(originalTokens[0]) && needsLeadingSpaceBefore(token)) out += " ";
    if (prev && needsSpaceBetween(prev, token)) out += " ";
    out += token.lexeme;
    prev = token;
  }

  const lastOriginal = originalTokens[originalTokens.length - 1];
  if (prev && lastOriginal && options.preserveTrailingBoundary && hasTrailingTrivia(originalInput, lastOriginal) && needsTrailingSpaceAfter(prev)) out += " ";
  return out;
}

function needsSpaceBetween(left: Token, right: Token): boolean {
  return needsSpaceForValidTokenBoundary(left.lexeme, right.lexeme);
}

const LEFT_BOUNDARY_PROBES = ["return", "let", "if", "true", "_", "0", "-", "&", "/", ">"] as const;
const RIGHT_BOUNDARY_PROBES = ["a", "true", "0", ".", "=", "-", "&", "*", ">"] as const;

function hasLeadingTrivia(token: Token): boolean {
  return token.span.start.offset > 0;
}

function hasTrailingTrivia(input: string, token: Token): boolean {
  return token.span.end.offset < input.length;
}

function needsLeadingSpaceBefore(token: Token): boolean {
  return LEFT_BOUNDARY_PROBES.some((left) => needsSpaceForValidTokenBoundary(left, token.lexeme));
}

function needsTrailingSpaceAfter(token: Token): boolean {
  return RIGHT_BOUNDARY_PROBES.some((right) => needsSpaceForValidTokenBoundary(token.lexeme, right));
}

function needsSpaceForValidTokenBoundary(left: string, right: string): boolean {
  return !keepsSameTokenBoundary(left, right);
}

function keepsSameTokenBoundary(left: string, right: string): boolean {
  try {
    const merged = tokenize(left + right).filter((token) => token.kind !== "eof");
    return merged.length === 2 && merged[0]?.lexeme === left && merged[1]?.lexeme === right;
  } catch {
    return false;
  }
}
