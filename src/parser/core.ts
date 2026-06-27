import type { Module } from "../ast.js";
import { emptyModule } from "../ast.js";
import type { Token } from "../lexer.js";

export class Parser {
  tokens: Token[];
  current = 0;
  inForHeader = false;

  constructor(tokens: Token[]) {
    this.tokens = tokens.slice();
  }

  parse(): Module {
    const module = emptyModule();
    while (!this.isAtEnd()) {
      while (this.match(";")) undefined;
      if (this.isAtEnd()) break;
      const decl = this.declaration();
      module.declarations.push(decl);
      switch (decl.kind) {
        case "EnableDecl":
          module.enables.push(decl);
          break;
        case "DiagnosticDecl":
          module.diagnostics.push(decl);
          break;
        case "StructDecl":
          module.structs.push(decl);
          break;
        case "FunctionDecl":
          module.functions.push(decl);
          break;
        case "VarDecl":
          module.globalVars.push(decl);
          break;
        case "LexicalDecl":
          module.values.push(decl);
          break;
        case "AliasDecl":
          module.aliases.push(decl);
          break;
        case "OverrideDecl":
          module.overrides.push(decl);
          break;
      }
    }
    return module;
  }
}
