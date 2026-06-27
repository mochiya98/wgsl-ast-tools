import { tokenize } from "../../dist/es/index.js";
import { appendText, createElement } from "./dom.js";

const WGSL_TYPE_TOKENS = new Set([
  "bool",
  "f16",
  "f32",
  "f64",
  "i32",
  "i64",
  "u32",
  "u64",
  "vec2",
  "vec3",
  "vec4",
  "mat2x2",
  "mat2x3",
  "mat2x4",
  "mat3x2",
  "mat3x3",
  "mat3x4",
  "mat4x2",
  "mat4x3",
  "mat4x4",
  "array",
  "atomic",
  "ptr",
  "sampler",
  "sampler_comparison",
  "texture_1d",
  "texture_2d",
  "texture_2d_array",
  "texture_3d",
  "texture_cube",
  "texture_cube_array",
  "texture_multisampled_2d",
  "texture_storage_1d",
  "texture_storage_2d",
  "texture_storage_2d_array",
  "texture_storage_3d",
  "texture_depth_2d",
  "texture_depth_2d_array",
  "texture_depth_cube",
  "texture_depth_cube_array",
  "texture_depth_multisampled_2d",
]);

const WGSL_CONTROL_TOKENS = new Set([
  "break",
  "case",
  "continue",
  "continuing",
  "default",
  "discard",
  "else",
  "for",
  "if",
  "loop",
  "return",
  "switch",
  "while",
]);

export class WgslHighlighter {
  safeTokens(source) {
    try {
      return tokenize(source).filter((token) => token.kind !== "eof");
    } catch {
      return this.collectRecoverableTokens(source);
    }
  }

  setHighlightedCode(element, source, tokens = this.safeTokens(source)) {
    element.replaceChildren(this.renderHighlightedCode(element.ownerDocument, source, tokens));
  }

  collectRecoverableTokens(source) {
    const tokens = [];
    for (const part of this.recoverableHighlightParts(source)) {
      if (part.kind !== "code") continue;
      try {
        for (const token of tokenize(source.slice(part.start, part.end))) {
          if (token.kind !== "eof") {
            tokens.push(this.shiftTokenOffset(token, part.start));
          }
        }
      } catch {
        // Invalid code fragments can remain around parse errors. Keep the
        // recoverable tokens from other fragments so highlighting degrades
        // locally instead of dropping the whole source buffer.
      }
    }
    return tokens;
  }

  shiftTokenOffset(token, offset) {
    return {
      ...token,
      span: {
        start: {
          ...token.span.start,
          offset: token.span.start.offset + offset,
        },
        end: { ...token.span.end, offset: token.span.end.offset + offset },
      },
    };
  }

  recoverableHighlightParts(source) {
    const parts = [];
    let codeStart = 0;
    const push = (kind, start, end) => {
      if (start < end) parts.push({ kind, start, end });
    };

    for (let i = 0; i < source.length; ) {
      if (source.startsWith("//", i)) {
        const end = this.lineCommentEnd(source, i + 2);
        if (end === source.length) {
          push("code", codeStart, i);
          push("protected", i, source.length);
          return parts;
        }
        i = end;
        continue;
      }

      if (source.startsWith("/*", i)) {
        const end = this.findBlockCommentEnd(source, i + 2);
        if (end === undefined) {
          push("code", codeStart, i);
          push("protected", i, source.length);
          return parts;
        }
        i = end;
        continue;
      }

      if (source.startsWith("*/", i)) {
        push("protected", codeStart, i + 2);
        i += 2;
        codeStart = i;
        continue;
      }

      i++;
    }

    push("code", codeStart, source.length);
    return parts;
  }

  lineCommentEnd(source, start) {
    const newline = source.indexOf("\n", start);
    return newline === -1 ? source.length : newline + 1;
  }

  renderHighlightedCode(documentRef, source, tokens) {
    const fragment = documentRef.createDocumentFragment();
    let cursor = 0;
    tokens
      .filter((token) => token.kind !== "eof")
      .sort((a, b) => a.span.start.offset - b.span.start.offset)
      .forEach((token, index, sortedTokens) => {
        const start = token.span.start.offset;
        const end = token.span.end.offset;
        if (start < cursor || end < start) return;
        this.appendGap(fragment, source.slice(cursor, start));
        this.appendToken(
          fragment,
          token,
          sortedTokens[index - 1],
          sortedTokens[index + 1],
        );
        cursor = end;
      });
    this.appendGap(fragment, source.slice(cursor));
    if (source.endsWith("\n")) fragment.appendChild(documentRef.createTextNode("\n"));
    return fragment;
  }

  appendToken(parent, token, previousToken, nextToken) {
    const span = createElement(parent.ownerDocument, "span", {
      className: this.tokenClass(token, previousToken, nextToken),
      textContent: token.lexeme,
    });
    parent.appendChild(span);
  }

  tokenClass(token, previousToken, nextToken) {
    if (token.kind === "keyword") {
      if (WGSL_TYPE_TOKENS.has(token.lexeme)) return "tok-type";
      if (WGSL_CONTROL_TOKENS.has(token.lexeme)) return "tok-control";
      return "tok-keyword";
    }
    if (token.kind === "bool") return "tok-bool";
    if (token.kind === "int" || token.kind === "float") return "tok-number";
    if (token.kind === "operator") return "tok-operator";
    if (token.kind === "punct") return "tok-punct";
    if (previousToken?.lexeme === "@") return "tok-attribute";
    if (previousToken?.lexeme === "fn" || nextToken?.lexeme === "(") {
      return "tok-function";
    }
    return "tok-ident";
  }

  appendGap(parent, text) {
    let cursor = 0;
    for (let i = 0; i < text.length; ) {
      if (text.startsWith("//", i)) {
        const newline = text.indexOf("\n", i + 2);
        const end = newline === -1 ? text.length : newline;
        appendText(parent, text.slice(cursor, i));
        this.appendComment(parent, text.slice(i, end));
        cursor = end;
        i = end;
        continue;
      }

      if (text.startsWith("/*", i)) {
        const end = this.findBlockCommentEnd(text, i + 2) ?? text.length;
        appendText(parent, text.slice(cursor, i));
        this.appendComment(parent, text.slice(i, end));
        cursor = end;
        i = end;
        continue;
      }

      if (text.startsWith("*/", i)) {
        // A gap ending with a lone terminator is a preserved suffix of a
        // block comment whose opener was outside the recoverable token
        // fragment. Highlight the preserved prefix as comment text.
        const end = i + 2;
        this.appendComment(parent, text.slice(cursor, end));
        cursor = end;
        i = end;
        continue;
      }

      i++;
    }
    appendText(parent, text.slice(cursor));
  }

  appendComment(parent, text) {
    if (!text) return;
    const span = createElement(parent.ownerDocument, "span", {
      className: "tok-comment",
      textContent: text,
    });
    parent.appendChild(span);
  }

  findBlockCommentEnd(source, start) {
    let depth = 1;
    for (let i = start; i < source.length; ) {
      if (source.startsWith("/*", i)) {
        depth++;
        i += 2;
      } else if (source.startsWith("*/", i)) {
        depth--;
        i += 2;
        if (depth === 0) return i;
      } else {
        i++;
      }
    }
    return undefined;
  }
}
