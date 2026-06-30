import { cloneModulePreservingReferences, emptyModule, reindexModule, type BlockStmt, type Module, type Position } from "../ast.js";
import { encode, encodeStatementListFragment } from "../encode.js";
import { scanTriviaOrComment, tokenize, type Token } from "../lexer.js";
import { parse, parseStatementListFragment, type ParseFragmentKind } from "../parser/index.js";
import { needsSpaceAtUnknownLeftBoundary, needsSpaceAtUnknownRightBoundary, needsSpaceBetweenLexemes } from "../internal/token-boundary.js";
import { walk } from "../walk.js";
import { applyMinify, addMinifyPlan } from "./apply.js";
import { emptyMinifyPlan } from "./plan.js";
import type { MinifyOptions, MinifyPlan, MinifyTokenInfo } from "./types.js";
import type { RemoveUnusedOptions } from "./unused.js";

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

    const trivia = scanTriviaOrComment(input, i);
    if (!trivia) {
      i++;
      continue;
    }

    if ((trivia.kind === "lineComment" || trivia.kind === "blockComment") && !trivia.closed) {
      push("code", codeStart, trivia.start);
      push("protected", trivia.start, input.length);
      return parts;
    }

    i = trivia.end;
  }

  push("code", codeStart, input.length);
  return parts;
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
  boundary: TokenBoundaryOptions;
  tokenCount: number;
}

interface TokenRange {
  startIndex: number;
  endIndex: number;
  startOffset: number;
  endOffset: number;
}

interface FragmentCapabilities {
  parseKind: ParseFragmentKind;
  closedLocalScope: boolean;
  closedModuleScope: boolean;
  exposedLeadingBoundary: boolean;
  exposedTrailingBoundary: boolean;
}

interface FragmentStrategy {
  name: string;
  findEnds(tokens: Token[], startIndex: number, context: FallbackFragmentContext): number[];
  capabilities(range: TokenRange, context: FallbackFragmentContext): readonly FragmentCapabilities[];
}

const semicolonFragmentStrategy: FragmentStrategy = {
  name: "semicolon",
  findEnds(tokens, startIndex) {
    const end = findCompleteSemicolonEnd(tokens, startIndex);
    return end === undefined ? [] : [end];
  },
  capabilities(range, context) {
    return [
      fragmentCapabilities("module", range, context, false),
      fragmentCapabilities("statementList", range, context, false),
    ];
  },
};

const bracedFragmentStrategy: FragmentStrategy = {
  name: "braced",
  findEnds(tokens, startIndex, context) {
    return findCompleteStatementCandidateEnds(tokens, startIndex, context);
  },
  capabilities(range, context) {
    return [
      fragmentCapabilities("module", range, context, true),
      fragmentCapabilities("statementList", range, context, true),
    ];
  },
};

const FRAGMENT_STRATEGIES: readonly FragmentStrategy[] = [
  bracedFragmentStrategy,
  semicolonFragmentStrategy,
];

function fragmentCapabilities(
  parseKind: ParseFragmentKind,
  range: TokenRange,
  context: FallbackFragmentContext,
  closedLocalScope: boolean,
): FragmentCapabilities {
  const exposedLeadingBoundary = context.boundary.preserveLeadingBoundary && range.startIndex === 0;
  const exposedTrailingBoundary = context.boundary.preserveTrailingBoundary && range.endIndex === context.tokenCount;
  return {
    parseKind,
    closedLocalScope,
    closedModuleScope: parseKind === "module" && !exposedLeadingBoundary && !exposedTrailingBoundary && range.startIndex === 0 && range.endIndex === context.tokenCount,
    exposedLeadingBoundary,
    exposedTrailingBoundary,
  };
}

function tryReplacement(
  input: string,
  tokens: Token[],
  startIndex: number,
  options: MinifyOptions,
  plan: MinifyPlan,
  context: FallbackFragmentContext,
): Replacement | undefined {
  if (!canStartFragmentAt(tokens, startIndex)) return undefined;

  for (const strategy of FRAGMENT_STRATEGIES) {
    for (const endIndex of strategy.findEnds(tokens, startIndex, context)) {
      const replacement = tryRangeReplacement(input, tokens, startIndex, endIndex, options, plan, context, strategy);
      if (replacement) return replacement;
    }
  }

  return undefined;
}


function canStartFragmentAt(tokens: Token[], startIndex: number): boolean {
  const token = tokens[startIndex]!;
  if (isStatementSeparator(token)) return false;
  // Do not treat the `if` part of an already-detached `else if` as an independent
  // fallback fragment. Keep fallback boundary policy centralized here instead of
  // spreading ad-hoc guards through candidate range discovery.
  return !(token.lexeme === "if" && tokens[startIndex - 1]?.lexeme === "else");
}

function tryRangeReplacement(
  input: string,
  tokens: Token[],
  startIndex: number,
  endIndex: number,
  options: MinifyOptions,
  plan: MinifyPlan,
  context: FallbackFragmentContext,
  strategy: FragmentStrategy,
): Replacement | undefined {
  const startOffset = tokens[startIndex]!.span.start.offset;
  const endOffset = tokens[endIndex - 1]!.span.end.offset;
  const source = input.slice(startOffset, endOffset);
  const range: TokenRange = { startIndex, endIndex, startOffset, endOffset };
  const code = minifyFragmentCandidates(
    source,
    options,
    plan,
    strategy.capabilities(range, context),
  );
  return code === undefined ? undefined : { startOffset, endOffset, nextIndex: endIndex, code };
}

type FragmentAst = Module | BlockStmt;

function minifyFragmentCandidates(
  source: string,
  options: MinifyOptions,
  plan: MinifyPlan,
  candidates: readonly FragmentCapabilities[],
): string | undefined {
  for (const caps of candidates) {
    const code = minifyFragment(source, options, plan, caps);
    if (code !== undefined) return code;
  }
  return undefined;
}

function minifyFragment(
  source: string,
  options: MinifyOptions,
  plan: MinifyPlan,
  caps: FragmentCapabilities,
): string | undefined {
  const canRemoveParens = (options.removeRedundantParens ?? true) && canRewriteExprBoundaries(caps);
  const parenAttempts = canRemoveParens ? [true, false] : [false];

  for (const removeRedundantParens of parenAttempts) {
    try {
      const ast = cloneFragmentPreservingReferences(parseFragmentSource(source, caps.parseKind));
      const fragmentPlan = applyMinifyToFragment(
        ast,
        optionsForFragment(options, caps, removeRedundantParens),
        removeUnusedOptionsForFragment(options, caps, ast, source),
      );
      const encoded = encodeFragmentAst(ast, caps.parseKind, removeRedundantParens);
      if (!preservesFragmentAst(ast, encoded, caps.parseKind)) continue;
      if (removeRedundantParens && !sameExposedBoundary(source, encoded)) continue;

      addMinifyPlan(plan, fragmentPlan);
      return encoded;
    } catch {
      // Try the next candidate or retry with preserved parentheses.
    }
  }
  return undefined;
}

function parseFragmentSource(source: string, kind: ParseFragmentKind): FragmentAst {
  return kind === "module" ? parse(source) : parseStatementListFragment(source);
}

function cloneFragmentPreservingReferences(ast: FragmentAst): FragmentAst {
  return ast.kind === "Module"
    ? cloneModulePreservingReferences(ast)
    : JSON.parse(JSON.stringify(ast)) as BlockStmt;
}

function optionsForFragment(
  userOptions: MinifyOptions,
  caps: FragmentCapabilities,
  removeRedundantParens: boolean,
): MinifyOptions {
  return {
    ...userOptions,
    renameLocals: (userOptions.renameLocals ?? true) && caps.closedLocalScope && caps.parseKind === "module",
    removeRedundantParens,
  };
}

function removeUnusedOptionsForFragment(
  userOptions: MinifyOptions,
  caps: FragmentCapabilities,
  ast: FragmentAst,
  source: string,
): RemoveUnusedOptions | false {
  if (!caps.closedLocalScope) return false;
  const pruneTopLevelUnused = userOptions.keepTopLevelUnused === false;
  const openScopes = openScopesForFragment(ast, caps, source);
  return {
    pruneTopLevel: caps.closedModuleScope && pruneTopLevelUnused,
    pruneLocals: true,
    pruneRootLocals: caps.parseKind === "module",
    removeConstAssert: caps.closedModuleScope ? "all" : "localsOnly",
    ...(openScopes ? { openScopes } : {}),
  };
}

function openScopesForFragment(ast: FragmentAst, caps: FragmentCapabilities, source: string): WeakSet<BlockStmt> | undefined {
  if (!caps.exposedTrailingBoundary) return undefined;

  const openScopes = new WeakSet<BlockStmt>();
  walk(ast, {
    enter(node) {
      if (
        node.kind === "LoopStmt" &&
        node.continuing === undefined &&
        node.span?.end.offset === source.length
      ) {
        openScopes.add(node.body);
      }
    },
  });
  return openScopes;
}

function canRewriteExprBoundaries(caps: FragmentCapabilities): boolean {
  // Boundary-sensitive rewrites are checked against the encoded replacement's
  // first/last token signature before the replacement is accepted.
  return caps.parseKind === "module" || caps.parseKind === "statementList";
}

function applyMinifyToFragment(
  ast: FragmentAst,
  options: MinifyOptions,
  removeUnused: RemoveUnusedOptions | false,
): MinifyPlan {
  if (ast.kind === "Module") return applyMinify(ast, options, { removeUnused });

  const module = moduleForStatementListFragment(ast);
  const plan = applyMinify(module, options, { removeUnused });
  return plan;
}

function moduleForStatementListFragment(block: BlockStmt): Module {
  const module = emptyModule();
  module.declarations.push({
    kind: "FunctionDecl",
    name: "__wgsl_ast_tools_fragment",
    params: [],
    returnAttrs: [],
    attributes: [],
    body: block,
  });
  return reindexModule(module);
}

function encodeFragmentAst(ast: FragmentAst, kind: ParseFragmentKind, removeRedundantParens: boolean): string {
  const options = { minify: true, preserveParens: !removeRedundantParens };
  return (kind === "module"
    ? encode(ast as Module, options)
    : encodeStatementListFragment(ast as BlockStmt, options)
  ).trim();
}

function preservesFragmentAst(ast: FragmentAst, encoded: string, kind: ParseFragmentKind): boolean {
  const reparsed = parseFragmentSource(encoded, kind);
  return JSON.stringify(stripNonSemanticFields(reparsed)) === JSON.stringify(stripNonSemanticFields(ast));
}

interface BoundarySignature {
  firstLexeme: string | undefined;
  lastLexeme: string | undefined;
}

function sameExposedBoundary(before: string, after: string): boolean {
  const beforeSignature = boundarySignature(before);
  const afterSignature = boundarySignature(after);
  return beforeSignature.firstLexeme === afterSignature.firstLexeme && beforeSignature.lastLexeme === afterSignature.lastLexeme;
}

function boundarySignature(source: string): BoundarySignature {
  const tokens = tokensWithoutEof(source);
  return {
    firstLexeme: tokens[0]?.lexeme,
    lastLexeme: tokens[tokens.length - 1]?.lexeme,
  };
}

function tokensWithoutEof(source: string): Token[] {
  return tokenize(source).filter((token) => token.kind !== "eof");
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

type DelimiterKey = "paren" | "bracket" | "brace";

const DELIMITERS = {
  "(": { key: "paren", delta: 1 },
  ")": { key: "paren", delta: -1 },
  "[": { key: "bracket", delta: 1 },
  "]": { key: "bracket", delta: -1 },
  "{": { key: "brace", delta: 1 },
  "}": { key: "brace", delta: -1 },
} as const satisfies Record<string, { key: DelimiterKey; delta: 1 | -1 }>;

interface DelimiterState {
  paren: number;
  bracket: number;
  brace: number;
  sawBrace: boolean;
}

type BalancedRangeEvent =
  | { kind: "semicolonAtTopLevel"; endIndex: number; token: Token }
  | { kind: "balancedAfterBrace"; endIndex: number; token: Token };

function* scanBalancedRanges(tokens: Token[], startIndex: number): Iterable<BalancedRangeEvent> {
  const depth: DelimiterState = { paren: 0, bracket: 0, brace: 0, sawBrace: false };

  for (let i = startIndex; i < tokens.length; i++) {
    const token = tokens[i]!;
    const delimiter = DELIMITERS[token.lexeme as keyof typeof DELIMITERS];
    if (delimiter) {
      depth[delimiter.key] += delimiter.delta;
      if (delimiter.key === "brace" && delimiter.delta > 0) depth.sawBrace = true;
    }

    if (delimiterDepthUnderflow(depth)) return;

    if (delimiterDepthBalanced(depth)) {
      if (token.lexeme === ";") yield { kind: "semicolonAtTopLevel", endIndex: i + 1, token };
      if (depth.sawBrace) yield { kind: "balancedAfterBrace", endIndex: i + 1, token };
    }
  }
}

function delimiterDepthUnderflow(depth: DelimiterState): boolean {
  return depth.paren < 0 || depth.bracket < 0 || depth.brace < 0;
}

function delimiterDepthBalanced(depth: DelimiterState): boolean {
  return depth.paren === 0 && depth.bracket === 0 && depth.brace === 0;
}

function findCompleteSemicolonEnd(tokens: Token[], startIndex: number): number | undefined {
  for (const event of scanBalancedRanges(tokens, startIndex)) {
    if (event.kind === "semicolonAtTopLevel") return event.endIndex;
  }
  return undefined;
}

function findCompleteStatementCandidateEnds(
  tokens: Token[],
  startIndex: number,
  _context: FallbackFragmentContext,
): number[] {
  return findBracedCandidateEnds(tokens, startIndex)
    .filter((endIndex) => !isDanglingElseBoundary(tokens, endIndex));
}

function findBracedCandidateEnds(tokens: Token[], startIndex: number): number[] {
  const ends: number[] = [];
  for (const event of scanBalancedRanges(tokens, startIndex)) {
    if (event.kind === "balancedAfterBrace") ends.push(event.endIndex);
    if (event.kind === "semicolonAtTopLevel") break;
  }
  return ends.reverse();
}

function fallbackFragmentContext(tokens: Token[], boundary: TokenBoundaryOptions): FallbackFragmentContext {
  return {
    boundary,
    tokenCount: tokens.length,
  };
}

function isStatementSeparator(token: Token): boolean {
  // The parser accepts `;` as an empty module and the encoder emits that empty
  // module as an empty string. In fallback mode, a lone semicolon may be the
  // only separator left between rejected AST fragments, so never rewrite from
  // the semicolon token itself.
  return token.lexeme === ";";
}

function isDanglingElseBoundary(tokens: Token[], endIndex: number): boolean {
  return tokens[endIndex]?.lexeme === "else";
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
  return needsSpaceBetweenLexemes(left.lexeme, right.lexeme);
}

function hasLeadingTrivia(token: Token): boolean {
  return token.span.start.offset > 0;
}

function hasTrailingTrivia(input: string, token: Token): boolean {
  return token.span.end.offset < input.length;
}

function needsLeadingSpaceBefore(token: Token): boolean {
  return needsSpaceAtUnknownLeftBoundary(token.lexeme);
}

function needsTrailingSpaceAfter(token: Token): boolean {
  return needsSpaceAtUnknownRightBoundary(token.lexeme);
}

