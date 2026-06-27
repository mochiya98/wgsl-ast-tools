import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  parse,
  walkDecl,
  walkExpr,
  walkModule,
  walkStmt,
  walkType,
} from "../../dist/es/index.js";

describe("AST walker", () => {
  test("invokes visitor hooks for modules, declarations, statements, expressions, types and attributes", () => {
    const ast = parse(`
      @group(0) @binding(0) var<private> global: i32;
      override configurable;
      const no_type = 1;
      fn f(@location(0) p: i32) -> @location(0) i32 {
        var local;
        if true { discard; } else { return; }
        while false { break; }
        loop { continuing { break if true; } }
        return p;
      }
    `);
    const seen = [];
    walkModule(ast, {
      enterModule(node) {
        seen.push(node.kind);
        return node;
      },
      leaveModule(node) {
        seen.push(`/${node.kind}`);
        return node;
      },
      enterDecl(node) {
        seen.push(node.kind);
        return node;
      },
      leaveDecl(node) {
        seen.push(`/${node.kind}`);
        return node;
      },
      enterStmt(node) {
        seen.push(node.kind);
        return node;
      },
      leaveStmt(node) {
        seen.push(`/${node.kind}`);
        return node;
      },
      enterExpr(node) {
        seen.push(node.kind);
        return node;
      },
      leaveExpr(node) {
        seen.push(`/${node.kind}`);
        return node;
      },
      enterType(node) {
        seen.push(node.kind);
        return node;
      },
      leaveType(node) {
        seen.push(`/${node.kind}`);
        return node;
      },
      enterAttribute(attr) {
        seen.push(attr.name);
      },
      leaveAttribute(attr) {
        seen.push(`/${attr.name}`);
      },
    });
    assert.ok(seen.includes("Module"));
    assert.ok(seen.includes("BlockStmt"));
    assert.ok(seen.includes("/NamedType"));
    walkModule(ast, {});
  });

  test("rejects unknown AST node kinds", () => {
    assert.throws(
      () => walkDecl({ kind: "BogusDecl" }, {}),
      /unexpected AST kind/,
    );
    assert.throws(
      () => walkStmt({ kind: "BogusStmt" }, {}),
      /unexpected AST kind/,
    );
    assert.throws(
      () => walkExpr({ kind: "BogusExpr" }, {}),
      /unexpected AST kind/,
    );
    assert.throws(
      () => walkType({ kind: "BogusType" }, {}),
      /unexpected AST kind/,
    );
  });
});
