import {
  isBinaryDigit,
  isDigit,
  isHexDigit,
  isOctalDigit,
} from "./char-class.js";

export interface NumericLiteralScan {
  kind: "int" | "float";
  length: number;
  radix?: 2 | 8 | 10 | 16;
  suffix: string;
  body: string;
  valid: boolean;
  error?: {
    message: string;
    offset: number;
  };
}

const INTEGER_SUFFIXES = ["li", "lu", "i", "u"] as const;
const FLOAT_SUFFIXES = ["lf", "f", "h"] as const;

export function scanNumericLiteral(
  source: string,
  offset = 0,
): NumericLiteralScan | undefined {
  const first = source[offset] ?? "";
  if (!isDigit(first) && !(first === "." && isDigit(source[offset + 1] ?? "")))
    return undefined;

  let index = offset;
  let kind: "int" | "float" = "int";
  let radix: 2 | 8 | 10 | 16 = 10;

  const peek = (ahead = 0): string => source[index + ahead] ?? "";
  const invalid = (message: string): NumericLiteralScan =>
    finish(false, message, index - offset);

  const finish = (
    valid: boolean,
    message?: string,
    errorOffset?: number,
  ): NumericLiteralScan => {
    const suffixStart = index;
    let suffix = "";
    if (source.startsWith("lf", index)) {
      kind = "float";
      suffix = "lf";
      index += 2;
    } else if (peek() === "f" || peek() === "h") {
      kind = "float";
      suffix = peek();
      index++;
    } else if (
      source.startsWith("li", index) ||
      source.startsWith("lu", index)
    ) {
      suffix = source.slice(index, index + 2);
      index += 2;
    } else if (peek() === "i" || peek() === "u") {
      suffix = peek();
      index++;
    }
    const scan: NumericLiteralScan = {
      kind,
      length: index - offset,
      radix,
      suffix,
      body: source.slice(offset, suffixStart),
      valid,
    };
    if (!valid)
      scan.error = {
        message: message ?? "invalid numeric literal",
        offset: errorOffset ?? suffixStart - offset,
      };
    return scan;
  };

  if (peek() === "0" && (peek(1) === "x" || peek(1) === "X")) {
    radix = 16;
    index += 2;
    if (!isHexDigit(peek())) return invalid("expected hexadecimal digit");
    while (isHexDigit(peek())) index++;
    if (peek() === ".") {
      kind = "float";
      index++;
      while (isHexDigit(peek())) index++;
    }
    if (peek() === "p" || peek() === "P") {
      kind = "float";
      index++;
      if (peek() === "+" || peek() === "-") index++;
      if (!isDigit(peek())) return invalid("expected exponent digit");
      while (isDigit(peek())) index++;
    }
  } else if (peek() === "0" && (peek(1) === "b" || peek(1) === "B")) {
    radix = 2;
    index += 2;
    if (!isBinaryDigit(peek())) return invalid("expected binary digit");
    while (isBinaryDigit(peek())) index++;
  } else if (peek() === "0" && (peek(1) === "o" || peek(1) === "O")) {
    radix = 8;
    index += 2;
    if (!isOctalDigit(peek())) return invalid("expected octal digit");
    while (isOctalDigit(peek())) index++;
  } else {
    while (isDigit(peek())) index++;
    if (peek() === ".") {
      kind = "float";
      index++;
      while (isDigit(peek())) index++;
    }
    if (peek() === "e" || peek() === "E") {
      kind = "float";
      index++;
      if (peek() === "+" || peek() === "-") index++;
      if (!isDigit(peek())) return invalid("expected exponent digit");
      while (isDigit(peek())) index++;
    }
  }

  return finish(true);
}

export function parseIntegerLiteralValue(
  scan: NumericLiteralScan,
): bigint | undefined {
  if (!scan.valid || scan.kind !== "int") return undefined;
  const parsed = parseIntegerBody(scan.body);
  return parsed?.value;
}

export function normalizeNumericLiteral(source: string): string {
  const scan = scanNumericLiteral(source, 0);
  if (!scan || !scan.valid || scan.length !== source.length) return source;
  return scan.kind === "int"
    ? normalizeIntLiteral(source, scan)
    : normalizeFloatLiteral(source, scan);
}

export function numericSuffixKind(suffix: string): "int" | "float" | undefined {
  if ((INTEGER_SUFFIXES as readonly string[]).includes(suffix)) return "int";
  if ((FLOAT_SUFFIXES as readonly string[]).includes(suffix)) return "float";
  return undefined;
}

function normalizeIntLiteral(
  original: string,
  scan: NumericLiteralScan,
): string {
  const parsed = parseIntegerBody(scan.body);
  if (!parsed) return original;

  const decimal = parsed.value.toString(10) + scan.suffix;
  const baseCandidate =
    parsed.prefix +
    parsed.digits.toLowerCase().replace(/^0+(?=[0-9a-f])/, "") +
    scan.suffix;

  return shortestLiteral(original, [decimal, baseCandidate]);
}

function parseIntegerBody(
  body: string,
): { value: bigint; prefix: string; digits: string } | undefined {
  const lower = body.toLowerCase();
  let prefix = "";
  let digits = body;
  let radix = 10n;
  if (lower.startsWith("0x")) {
    prefix = "0x";
    digits = body.slice(2);
    radix = 16n;
  } else if (lower.startsWith("0b")) {
    prefix = "0b";
    digits = body.slice(2);
    radix = 2n;
  } else if (lower.startsWith("0o")) {
    prefix = "0o";
    digits = body.slice(2);
    radix = 8n;
  }
  if (digits.length === 0) return undefined;
  let value = 0n;
  for (const ch of digits.toLowerCase()) {
    const parsedDigit = parseInt(ch, 36);
    if (Number.isNaN(parsedDigit)) return undefined;
    const digit = BigInt(parsedDigit);
    if (digit >= radix) return undefined;
    value = value * radix + digit;
  }
  return { value, prefix, digits };
}

function normalizeFloatLiteral(
  original: string,
  scan: NumericLiteralScan,
): string {
  if (/^0[xX]/.test(scan.body)) return original;

  const match = scan.body.match(/^(\d*)(?:\.(\d*))?(?:[eE]([+-]?)(\d+))?$/);
  if (!match) return original;
  if (!scan.body.includes(".") && !/[eE]/.test(scan.body)) return original;

  const hadDot = scan.body.includes(".");
  const hadExponent = /[eE]/.test(scan.body);
  let intPart = match[1]!;
  let fracPart = match[2];
  const expSign = match[3] ?? "";
  let expDigits = match[4] ?? "";

  intPart = intPart.replace(/^0+(?=\d)/, "");
  if (intPart === "" && (fracPart === undefined || fracPart === ""))
    intPart = "0";
  if (fracPart !== undefined) fracPart = fracPart.replace(/0+$/, "");
  if (expDigits) expDigits = expDigits.replace(/^0+(?=\d)/, "");

  const exponent = hadExponent
    ? `e${expSign === "-" ? "-" : ""}${expDigits || "0"}`
    : "";
  let mantissa: string;

  if (hadExponent) {
    if (fracPart && fracPart.length > 0)
      mantissa = `${intPart || "0"}.${fracPart}`;
    else mantissa = intPart || "0";
  } else {
    const fraction = fracPart && fracPart.length > 0 ? fracPart : "0";
    if ((intPart === "0" || intPart === "") && fraction !== "0")
      mantissa = `.${fraction}`;
    else mantissa = `${intPart || "0"}.${fraction}`;
  }

  return shortestLiteral(original, [`${mantissa}${exponent}${scan.suffix}`]);
}

function shortestLiteral(original: string, candidates: string[]): string {
  let best = original;
  for (const candidate of candidates) {
    if (
      candidate.length < best.length ||
      (candidate.length === best.length && candidate < best)
    )
      best = candidate;
  }
  return best;
}
