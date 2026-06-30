import { isDigit, isIdentPart, isIdentStart } from "./char-class.js";
import { tokenize } from "../lexer.js";
import { scanNumericLiteral } from "./numeric-literal.js";
import { OPERATOR_LEXEMES } from "./syntax.js";

const OPERATOR_LEXEME_SET = new Set<string>(OPERATOR_LEXEMES);
const COMPOUND_BOUNDARY_SUFFIXES = buildCompoundBoundarySuffixes();

export function needsSpaceBetweenLexemes(left: string, right: string): boolean {
  if (left.length === 0 || right.length === 0) return false;

  const rightFirst = right[0]!;

  if (isIdentifierLikeLexeme(left)) return isIdentPart(rightFirst);
  if (isNumberStartLexeme(left)) return needsSpaceAfterNumber(left, right);
  if (left === ".") return isDigit(rightFirst);

  return canStartCompoundBoundaryToken(left, right);
}

export function tokenBoundarySpace(
  left: string | undefined,
  right: string | undefined,
): "" | " " {
  return left && right && needsSpaceBetweenLexemes(left, right) ? " " : "";
}

export function needsSpaceAtUnknownLeftBoundary(right: string): boolean {
  if (right.length === 0) return false;
  const first = right[0]!;
  if (isIdentPart(first) || isDigit(first) || first === ".") return true;
  for (const suffixes of COMPOUND_BOUNDARY_SUFFIXES.values()) {
    if (suffixes.some((suffix) => right.startsWith(suffix))) return true;
  }
  return false;
}

export function needsSpaceAtUnknownRightBoundary(left: string): boolean {
  if (left.length === 0) return false;
  if (isIdentifierLikeLexeme(left) || isNumberStartLexeme(left) || left === ".")
    return true;
  return COMPOUND_BOUNDARY_SUFFIXES.has(left);
}

function needsSpaceAfterNumber(left: string, right: string): boolean {
  const rightFirst = right[0]!;

  // Preserve the previous conservative behavior for adjacent numeric-looking
  // fragments. Some invalid-looking pairs are still separated because this
  // helper is used defensively at chunk boundaries in the token minifier.
  if (isDigit(rightFirst) || rightFirst === ".") return true;
  if (!isIdentStart(rightFirst)) return false;

  const joinedNumber = scanNumericLiteral(left + right, 0);
  return (
    joinedNumber === undefined ||
    !joinedNumber.valid ||
    joinedNumber.length > left.length
  );
}

function canStartCompoundBoundaryToken(left: string, right: string): boolean {
  const suffixes = COMPOUND_BOUNDARY_SUFFIXES.get(left);
  if (!suffixes) return false;
  return suffixes.some((suffix) => right.startsWith(suffix));
}

function buildCompoundBoundarySuffixes(): Map<string, string[]> {
  const suffixesByPrefix = new Map<string, string[]>();
  for (const lexeme of [...OPERATOR_LEXEMES, "//", "/*"]) {
    if (lexeme.length <= 1) continue;
    for (let prefixLength = 1; prefixLength < lexeme.length; prefixLength++) {
      const prefix = lexeme.slice(0, prefixLength);
      if (!OPERATOR_LEXEME_SET.has(prefix)) continue;
      const suffix = lexeme.slice(prefixLength);
      const suffixes = suffixesByPrefix.get(prefix);
      if (suffixes) suffixes.push(suffix);
      else suffixesByPrefix.set(prefix, [suffix]);
    }
  }
  return suffixesByPrefix;
}

function isIdentifierLikeLexeme(value: string): boolean {
  if (!isIdentStart(value[0] ?? "")) return false;
  for (let i = 1; i < value.length; i++) {
    if (!isIdentPart(value[i]!)) return false;
  }
  return true;
}

function isNumberStartLexeme(value: string): boolean {
  return (
    isDigit(value[0] ?? "") || (value[0] === "." && isDigit(value[1] ?? ""))
  );
}

export function firstTokenLexeme(source: string): string | undefined {
  try {
    for (const token of tokenize(source)) {
      if (token.kind !== "eof") return token.lexeme;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function lastTokenLexeme(source: string): string | undefined {
  try {
    let last: string | undefined;
    for (const token of tokenize(source)) {
      if (token.kind !== "eof") last = token.lexeme;
    }
    return last;
  } catch {
    return undefined;
  }
}
