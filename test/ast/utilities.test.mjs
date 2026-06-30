import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  assertNever,
  collectMinifyPlan,
  emptyModule,
  encode,
  minify,
  parse,
  reindexModule,
} from "../../dist/es/index.js";
import { ScopedBindings } from "../../dist/es/scoped-walk.js";

describe("AST utilities and manual AST encoding", () => {
  test("reindexes const_assert declarations and rejects unknown AST kinds", () => {
    const module = parse("const_assert(true);");
    assert.equal(reindexModule(module).declarations[0].kind, "ConstAssertDecl");

    const res = minify(module);
    assert.equal(res.mode, "ast");
    assert.equal(res.code, "");
    assert.equal(res.plan.removedUnused, 1);

    assert.deepEqual(collectMinifyPlan(emptyModule()).renames, []);
    assert.throws(
      () => assertNever({ kind: "NotARealNode" }),
      /unexpected AST kind/,
    );
    assert.throws(
      () =>
        reindexModule({
          ...emptyModule(),
          declarations: [{ kind: "BogusDecl" }],
        }),
      /unexpected AST kind/,
    );
  });

  test("encodes manually-built loop and for statement AST nodes", () => {
    const module = {
      ...emptyModule(),
      declarations: [
        {
          kind: "FunctionDecl",
          name: "f",
          params: [],
          returnAttrs: [],
          attributes: [],
          body: {
            kind: "BlockStmt",
            statements: [
              { kind: "LoopStmt", body: { kind: "BlockStmt", statements: [] } },
              {
                kind: "ForStmt",
                init: { kind: "BlockStmt", statements: [] },
                condition: {
                  kind: "BinaryExpr",
                  op: "??",
                  left: { kind: "LiteralExpr", literalKind: "int", value: "1" },
                  right: {
                    kind: "LiteralExpr",
                    literalKind: "int",
                    value: "2",
                  },
                },
                body: { kind: "BlockStmt", statements: [] },
              },
            ],
          },
        },
      ],
    };
    reindexModule(module);
    const pretty = encode(module);
    assert.match(pretty, /loop \{\}/);
    assert.match(pretty, /for\(\{\};1 \?\? 2;\)/);
  });

  test("keeps invalid manually-built numeric literals unchanged", () => {
    const literal = (value, literalKind = "int") => ({
      kind: "LiteralExpr",
      literalKind,
      value,
    });
    const names = [
      "bad",
      "bad_digit",
      "bad_char",
      "hex_float",
      "float_no_decimal",
      "float_bad",
      "dot_only",
    ];
    const values = ["0x", "0b2", "1_", "0x1p0", "1h", "abc", "."];
    const declarations = values.map((value, i) => ({
      kind: "LexicalDecl",
      name: names[i],
      isConst: true,
      init: literal(value, i >= 3 ? "float" : "int"),
    }));
    declarations.push({
      kind: "LexicalDecl",
      name: "fold_bad_int",
      isConst: true,
      init: {
        kind: "BinaryExpr",
        op: "+",
        left: literal("0x"),
        right: literal("1"),
      },
    });
    declarations.push({
      kind: "LexicalDecl",
      name: "zero_hex",
      isConst: true,
      init: literal("0x000"),
    });
    const ast = reindexModule({ ...emptyModule(), declarations });
    const res = minify(ast, { renameLocals: false });
    assert.ok(res.plan.normalizedLiterals >= 1);
  });

  test("resolves scoped bindings from nearest lexical scope", () => {
    const root = new ScopedBindings();
    root.set("shared", "root");
    root.set("rootOnly", 1);

    const child = root.child();
    child.set("shared", "child");

    assert.equal(root.hasLocal("shared"), true);
    assert.equal(child.hasLocal("rootOnly"), false);
    assert.equal(child.lookup("shared"), "child");
    assert.equal(child.lookup("rootOnly"), 1);
    assert.equal(child.lookup("missing"), undefined);
  });
});
