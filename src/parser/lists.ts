import type { ParserContext } from "./core.js";
import { check, isAtEnd, isTemplateClose, match } from "./tokens.js";

export interface SeparatedListOptions<T> {
  end: string | readonly string[];
  separator?: string;
  parseItem: () => T;
  allowTrailing?: boolean;
  allowEmpty?: boolean;
  stopAtTemplateClose?: boolean;
}

export function parseSeparatedList<T>(
  p: ParserContext,
  {
    end,
    separator = ",",
    parseItem,
    allowTrailing = true,
    allowEmpty = false,
    stopAtTemplateClose = false,
  }: SeparatedListOptions<T>,
): T[] {
  const items: T[] = [];
  while (!isListEnd(p, end, stopAtTemplateClose) && !isAtEnd(p)) {
    if (allowEmpty && match(p, separator)) continue;
    items.push(parseItem());
    if (!match(p, separator)) break;
    if (allowTrailing && isListEnd(p, end, stopAtTemplateClose)) break;
  }
  return items;
}

function isListEnd(
  p: ParserContext,
  end: string | readonly string[],
  stopAtTemplateClose: boolean,
): boolean {
  const ends = typeof end === "string" ? [end] : end;
  return (
    ends.some((lexeme) => check(p, lexeme)) ||
    (stopAtTemplateClose && isTemplateClose(p))
  );
}
