export function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    ch === "_" ||
    code >= 0x80
  );
}

export function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch);
}

export function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

export function isHexDigit(ch: string): boolean {
  return isDigit(ch) || (ch >= "A" && ch <= "F") || (ch >= "a" && ch <= "f");
}

export function isBinaryDigit(ch: string): boolean {
  return ch === "0" || ch === "1";
}

export function isOctalDigit(ch: string): boolean {
  return ch >= "0" && ch <= "7";
}
