import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { bindingOf, createSemanticWalkVisitor, isDeclNode, isExprNode, isStmtNode, isTypeNode, moduleIndexForDecl, parse, referenceOf, semanticRootScope, walk } from "../../dist/es/index.js";

const ident = (name) => ({ kind: "IdentExpr", name });
const intLit = (value = "1") => ({ kind: "LiteralExpr", literalKind: "int", value });
const boolLit = (value = "true") => ({ kind: "LiteralExpr", literalKind: "bool", value });
const block = (statements = []) => ({ kind: "BlockStmt", statements });
const exprStmt = (expr) => ({ kind: "ExprStmt", expr });
const fnDecl = (body = block()) => ({
  kind: "FunctionDecl",
  name: "f",
  params: [],
  returnAttrs: [],
  attributes: [],
  body,
});

describe("AST walk()", () => {
  test("walks a Module root through declarations and descendants", () => {
    const ast = parse(`
      @group(0) @binding(0) var<private> global: i32;
      fn f(@location(0) p: i32) -> @location(0) i32 {
        var local: i32;
        return p;
      }
    `);
    const seen = [];

    const result = walk(ast, {
      enter(node) {
        seen.push(node.kind);
      },
    });

    assert.equal(result, ast);
    assert.ok(seen.includes("Module"));
    assert.ok(seen.includes("FunctionDecl"));
    assert.ok(seen.includes("Parameter"));
    assert.ok(seen.includes("BlockStmt"));
    assert.ok(seen.includes("ReturnStmt"));
    assert.ok(seen.includes("IdentExpr"));
    assert.ok(seen.includes("NamedType"));
    assert.ok(seen.includes("Attribute"));
  });

  test("walks an Expr root as a standalone subtree", () => {
    const expr = {
      kind: "BinaryExpr",
      op: "+",
      left: ident("a"),
      right: ident("b"),
    };
    const seen = [];

    walk(expr, {
      enter(node) {
        seen.push(node.kind === "IdentExpr" ? node.name : node.kind);
      },
    });

    assert.deepEqual(seen, ["BinaryExpr", "a", "b"]);
  });

  test("uses preorder enter and postorder leave", () => {
    const expr = {
      kind: "BinaryExpr",
      op: "+",
      left: ident("a"),
      right: ident("b"),
    };
    const enter = [];
    const leave = [];

    walk(expr, {
      enter(node) {
        enter.push(node.kind === "IdentExpr" ? node.name : node.kind);
      },
      leave(node) {
        leave.push(node.kind === "IdentExpr" ? node.name : node.kind);
      },
    });

    assert.deepEqual(enter, ["BinaryExpr", "a", "b"]);
    assert.deepEqual(leave, ["a", "b", "BinaryExpr"]);
  });

  test("applies enter replacement before traversing children", () => {
    const expr = ident("root");
    const seen = [];

    const result = walk(expr, {
      enter(node, ctx) {
        seen.push(node.kind === "IdentExpr" ? node.name : node.kind);
        if (ctx.depth === 0) {
          ctx.replace({
            kind: "BinaryExpr",
            op: "+",
            left: intLit("1"),
            right: ident("child"),
          });
        }
      },
    });

    assert.equal(result.kind, "BinaryExpr");
    assert.deepEqual(seen, ["root", "LiteralExpr", "child"]);
  });

  test("applies leave replacement to object fields and arrays", () => {
    const root = block([
      exprStmt({ kind: "ParenExpr", expr: ident("x") }),
      exprStmt({ kind: "ParenExpr", expr: ident("y") }),
    ]);

    walk(root, {
      leave(node, ctx) {
        if (node.kind === "ParenExpr") ctx.replace(node.expr);
      },
    });

    assert.equal(root.statements[0].expr.kind, "IdentExpr");
    assert.equal(root.statements[0].expr.name, "x");
    assert.equal(root.statements[1].expr.kind, "IdentExpr");
    assert.equal(root.statements[1].expr.name, "y");
  });

  test("walk root mutation guards reject removal and splicing attempts", () => {
    const root = block([exprStmt(intLit("1"))]);

    assert.throws(
      () => walk(root, { enter(_node, ctx) { if (ctx.depth === 0) ctx.remove(); } }),
      /cannot remove AST node for role "root"/,
    );
    assert.throws(
      () => walk(root, { enter(_node, ctx) { if (ctx.depth === 0) ctx.splice([]); } }),
      /cannot splice AST node for role "root"/,
    );
  });

  test("returns root replacement", () => {
    const expr = { kind: "ParenExpr", expr: ident("x") };
    const result = walk(expr, {
      leave(node, ctx) {
        if (node.kind === "ParenExpr") ctx.replace(node.expr);
      },
    });

    assert.deepEqual(result, ident("x"));
  });

  test("ctx.skip() skips children but still calls leave", () => {
    const expr = {
      kind: "CallExpr",
      callee: ident("fn"),
      args: [ident("arg")],
    };
    const events = [];

    walk(expr, {
      enter(node, ctx) {
        events.push(`enter:${node.kind}`);
        if (node.kind === "CallExpr") ctx.skip();
      },
      leave(node) {
        events.push(`leave:${node.kind}`);
      },
    });

    assert.deepEqual(events, ["enter:CallExpr", "leave:CallExpr"]);
  });

  test("supports expression callees and reports malformed child shapes", () => {
    const blockBody = parse("fn f(){helper();}").functions[0].body;
    const call = blockBody.statements[0].expr;

    walk(call, {
      enter(node, ctx) {
        if (ctx.role === "callee" && node.kind === "IdentExpr") {
          ctx.replace({ kind: "MemberExpr", expr: ident("obj"), member: node.name });
        }
      },
    });

    assert.equal(call.callee.kind, "MemberExpr");
    assert.equal(call.callee.member, "helper");

    const badArray = parse("");
    badArray.declarations = { not: "an array" };
    assert.throws(
      () => walk(badArray, {}),
      /expected AST child array at Module\.declarations/,
    );

    const badChild = parse("fn f(){}");
    badChild.declarations[0].body = "not a block";
    assert.throws(
      () => walk(badChild, {}),
      /expected AST child at FunctionDecl\.body/,
    );

    assert.throws(
      () => walk("not an AST node", {}),
      /unexpected AST kind/,
    );
  });

  test("provides parent, field, index, depth, callee role and block role", () => {
    const call = {
      kind: "CallExpr",
      callee: ident("fn"),
      args: [ident("a"), ident("b")],
    };
    const edges = [];

    walk(call, {
      enter(node, ctx) {
        if (node.kind === "IdentExpr") {
          edges.push({
            name: node.name,
            role: ctx.role,
            field: ctx.field,
            index: ctx.index,
            depth: ctx.depth,
            parent: ctx.parent?.kind,
          });
        }
      },
    });

    assert.deepEqual(edges, [
      { name: "fn", role: "callee", field: "callee", index: undefined, depth: 1, parent: "CallExpr" },
      { name: "a", role: "expr", field: "args", index: 0, depth: 1, parent: "CallExpr" },
      { name: "b", role: "expr", field: "args", index: 1, depth: 1, parent: "CallExpr" },
    ]);

    const roles = [];
    walk(fnDecl(block()), {
      enter(node, ctx) {
        if (node.kind === "BlockStmt") roles.push({ role: ctx.role, field: ctx.field });
      },
    });
    assert.deepEqual(roles, [{ role: "block", field: "body" }]);
  });

  test("threads options.scope and visitor.scope() to descendants", () => {
    const root = block([block()]);
    const seen = [];

    walk(root, {
      enter(node, ctx) {
        if (node.kind === "BlockStmt") seen.push(`${node.kind}:${ctx.scope}`);
      },
      scope(node, ctx) {
        if (node.kind === "BlockStmt") return `${ctx.scope}/child-of-depth-${ctx.depth}`;
      },
    }, { scope: "root-scope" });

    assert.deepEqual(seen, [
      "BlockStmt:root-scope",
      "BlockStmt:root-scope/child-of-depth-0",
    ]);
  });

  test("visitor.edge can override traversal scope for a single child edge", () => {
    const stmt = {
      kind: "AssignStmt",
      left: {
        kind: "IndexExpr",
        expr: ident("a"),
        index: ident("i"),
      },
      right: {
        kind: "BinaryExpr",
        op: "+",
        left: ident("b"),
        right: ident("c"),
      },
    };
    const seen = [];
    const edgeEvents = [];

    walk(stmt, {
      enter(node, ctx) {
        if (node.kind === "IdentExpr") seen.push(`${node.name}:${ctx.scope}`);
      },
      edge(ctx) {
        if (ctx.parent.kind === "AssignStmt" || ctx.parent.kind === "IndexExpr") {
          edgeEvents.push({
            parent: ctx.parent.kind,
            child: ctx.child.kind,
            field: ctx.field,
            depth: ctx.depth,
            scope: ctx.scope,
            childScope: ctx.childScope,
            removable: ctx.removable,
          });
        }
        if (ctx.parent.kind === "AssignStmt" && ctx.field === "left") return "lhs";
        if (ctx.parent.kind === "IndexExpr" && ctx.field === "index") return "normal";
      },
    }, { scope: "normal" });

    assert.deepEqual(seen, ["a:lhs", "i:normal", "b:normal", "c:normal"]);
    assert.deepEqual(edgeEvents, [
      { parent: "AssignStmt", child: "IndexExpr", field: "left", depth: 1, scope: "normal", childScope: "normal", removable: false },
      { parent: "IndexExpr", child: "IdentExpr", field: "expr", depth: 2, scope: "lhs", childScope: "lhs", removable: false },
      { parent: "IndexExpr", child: "IdentExpr", field: "index", depth: 2, scope: "lhs", childScope: "lhs", removable: false },
      { parent: "AssignStmt", child: "BinaryExpr", field: "right", depth: 1, scope: "normal", childScope: "normal", removable: true },
    ]);
  });

  test("visitor.edge skip suppresses traversal of one child but keeps it", () => {
    const expr = {
      kind: "CallExpr",
      callee: ident("fn"),
      args: [ident("skip"), ident("visit")],
    };
    const seen = [];

    walk(expr, {
      enter(node) {
        seen.push(node.kind === "IdentExpr" ? node.name : node.kind);
      },
      edge(ctx) {
        if (ctx.field === "args" && ctx.index === 0) ctx.skip();
      },
    });

    assert.deepEqual(seen, ["CallExpr", "fn", "visit"]);
    assert.equal(expr.args[0].name, "skip");
  });

  test("visitor.edge can replace and remove child edges before traversal", () => {
    const root = block([
      exprStmt({ kind: "BinaryExpr", op: "+", left: ident("replace"), right: ident("keep") }),
      exprStmt(ident("dropStmt")),
      { kind: "ReturnStmt", value: ident("dropValue") },
    ]);
    const seen = [];

    walk(root, {
      enter(node) {
        seen.push(node.kind === "IdentExpr" ? node.name : node.kind);
      },
      edge(ctx) {
        if (ctx.parent.kind === "BinaryExpr" && ctx.field === "left") ctx.replace(intLit("42"));
        if (ctx.parent.kind === "BlockStmt" && ctx.index === 1) ctx.remove();
        if (ctx.parent.kind === "ReturnStmt" && ctx.field === "value") ctx.remove();
      },
    });

    assert.equal(root.statements.length, 2);
    assert.equal(root.statements[0].expr.left.kind, "LiteralExpr");
    assert.equal(root.statements[0].expr.left.value, "42");
    assert.equal(root.statements[1].kind, "ReturnStmt");
    assert.equal(root.statements[1].value, undefined);
    assert.deepEqual(seen, ["BlockStmt", "ExprStmt", "BinaryExpr", "LiteralExpr", "keep", "ReturnStmt"]);
  });


  test("visitor.scope receives an immutable context and cannot mutate traversal", () => {
    const root = block([exprStmt(ident("visible"))]);
    const seen = [];
    const scopeHasMutationMethods = [];

    const result = walk(root, {
      enter(node) {
        seen.push(node.kind === "IdentExpr" ? node.name : node.kind);
      },
      scope(_node, ctx) {
        scopeHasMutationMethods.push(
          ["replace", "remove", "splice", "skip", "stop"].some((key) => typeof ctx[key] === "function"),
        );
      },
    });

    assert.equal(result, root);
    assert.deepEqual(seen, ["BlockStmt", "ExprStmt", "visible"]);
    assert.deepEqual(scopeHasMutationMethods, [false, false, false]);
  });

  test("ctx.stop() while visiting an array child keeps later siblings unchanged", () => {
    const root = block([
      exprStmt(ident("first")),
      exprStmt(ident("stop")),
      exprStmt(ident("tail")),
    ]);
    const seen = [];

    walk(root, {
      enter(node, ctx) {
        seen.push(node.kind === "IdentExpr" ? node.name : node.kind);
        if (node.kind === "IdentExpr" && node.name === "stop") ctx.stop();
      },
    });

    assert.deepEqual(seen, ["BlockStmt", "ExprStmt", "first", "ExprStmt", "stop"]);
    assert.equal(root.statements.length, 3);
    assert.equal(root.statements[2].expr.name, "tail");
  });

  test("node category helpers recognize primary and extra AST categories", () => {
    assert.equal(isDeclNode({ kind: "FunctionDecl" }), true);
    assert.equal(isDeclNode({ kind: "BlockStmt" }), false);
    assert.equal(isStmtNode({ kind: "VarDecl" }), true);
    assert.equal(isExprNode({ kind: "IdentExpr" }), true);
    assert.equal(isExprNode({ kind: "NamedType" }), false);
    assert.equal(isTypeNode({ kind: "NamedType" }), true);
    assert.equal(isTypeNode({ kind: "IdentExpr" }), false);
  });

  test("ctx.remove() removes array children and optional children", () => {
    const root = block([
      exprStmt(ident("keep")),
      exprStmt(ident("drop")),
      { kind: "ReturnStmt", value: ident("optional") },
    ]);

    walk(root, {
      enter(node, ctx) {
        if (node.kind === "ExprStmt" && node.expr.kind === "IdentExpr" && node.expr.name === "drop") {
          ctx.remove();
        }
        if (node.kind === "IdentExpr" && node.name === "optional") {
          ctx.remove();
        }
      },
    });

    assert.equal(root.statements.length, 2);
    assert.equal(root.statements[0].expr.name, "keep");
    assert.equal(root.statements[1].kind, "ReturnStmt");
    assert.equal(root.statements[1].value, undefined);
  });

  test("ctx.stop() stops traversal after the current callback", () => {
    const expr = {
      kind: "BinaryExpr",
      op: "+",
      left: ident("a"),
      right: ident("b"),
    };
    const seen = [];

    walk(expr, {
      enter(node, ctx) {
        seen.push(node.kind === "IdentExpr" ? node.name : node.kind);
        if (node.kind === "IdentExpr" && node.name === "a") ctx.stop();
      },
      leave(node) {
        seen.push(`leave:${node.kind === "IdentExpr" ? node.name : node.kind}`);
      },
    });

    assert.deepEqual(seen, ["BinaryExpr", "a"]);
  });
  test("throws on invalid role replacement", () => {
    assert.throws(
      () => walk(block(), {
        enter(_node, ctx) {
          ctx.remove();
        },
      }),
      /cannot remove AST root|cannot remove AST node/,
    );

    assert.throws(
      () => walk({ kind: "BinaryExpr", op: "+", left: ident("a"), right: ident("b") }, {
        enter(node, ctx) {
          if (node.kind === "IdentExpr") ctx.replace(block());
        },
      }),
      /invalid AST replacement/,
    );

    assert.throws(
      () => walk(fnDecl(block()), {
        enter(node, ctx) {
          if (node.kind === "BlockStmt") {
            ctx.replace({ kind: "IfStmt", condition: boolLit(), body: block() });
          }
        },
      }),
      /invalid AST replacement/,
    );
  });

  test("validates absent or malformed child fields in manual AST nodes", () => {
    const emptyBlock = { kind: "BlockStmt" };
    walk(emptyBlock, {});
    assert.deepEqual(emptyBlock.statements, []);

    assert.throws(
      () => walk({ kind: "ExprStmt" }, {}),
      /expected AST child at ExprStmt\.expr/,
    );

    assert.throws(
      () => walk(block([undefined]), {}),
      /expected AST child at BlockStmt\.statements\[0\]/,
    );
  });

  test("throws on unknown AST node kinds", () => {
    assert.throws(
      () => walk({ kind: "BogusExpr" }, {}),
      /unexpected AST kind/,
    );
  });

  test("ctx.splice() replaces array children with multiple compatible nodes", () => {
    const root = block([
      exprStmt(ident("keep")),
      exprStmt(ident("expand")),
      exprStmt(ident("tail")),
    ]);

    walk(root, {
      leave(node, ctx) {
        if (node.kind === "ExprStmt" && node.expr.kind === "IdentExpr" && node.expr.name === "expand") {
          ctx.splice([exprStmt(ident("a")), exprStmt(ident("b"))]);
        }
      },
    });

    assert.deepEqual(root.statements.map((stmt) => stmt.expr.name), ["keep", "a", "b", "tail"]);

    assert.throws(
      () => walk({ kind: "ReturnStmt", value: ident("x") }, {
        enter(node, ctx) {
          if (node.kind === "IdentExpr") ctx.splice([ident("y")]);
        },
      }),
      /cannot splice AST node/,
    );
  });

  test("edge context exposes metadata and ctx.replace() updates ctx.child immediately", () => {
    const expr = { kind: "BinaryExpr", op: "+", left: ident("old"), right: ident("right") };
    const edgeChildren = [];

    walk(expr, {
      edge(ctx) {
        if (ctx.parent.kind === "BinaryExpr" && ctx.field === "left") {
          assert.equal(ctx.edgeMeta.exprRole, "value");
          ctx.replace(intLit("9"));
          edgeChildren.push(ctx.child.kind);
        }
      },
    });

    assert.deepEqual(edgeChildren, ["LiteralExpr"]);
    assert.equal(expr.left.kind, "LiteralExpr");
    assert.equal(expr.left.value, "9");
  });

  test("ast-query helpers classify bindings, references and module declaration indexes", () => {
    const ast = parse(`
      alias MyInt = i32;
      struct S { value: MyInt, }
      @compute @workgroup_size(1) fn main() { var x: MyInt; }
    `);

    assert.deepEqual(bindingOf(ast.aliases[0]), { node: ast.aliases[0], name: "MyInt", namespace: "type" });
    assert.deepEqual(referenceOf(ast.aliases[0].type), { node: ast.aliases[0].type, name: "i32", namespace: "type" });
    assert.equal(bindingOf(ast.functions[0]).namespace, "value");
    assert.equal(bindingOf(ast.structs[0].members[0]).namespace, "field");
    assert.deepEqual(moduleIndexForDecl(ast, ast.functions[0]), { declarations: 2, list: "functions", index: 0 });
  });

  test("semantic walker reports expression contexts from child edge metadata", () => {
    const stmt = {
      kind: "AssignStmt",
      left: { kind: "IndexExpr", expr: ident("buffer"), index: ident("i") },
      op: "=",
      right: ident("value"),
    };
    const refs = [];

    walk(stmt, createSemanticWalkVisitor({
      onReference(ref, ctx) {
        refs.push(`${ref.name}:${ctx.exprContext}`);
      },
    }), { scope: semanticRootScope(undefined) });

    assert.deepEqual(refs, ["buffer:storageReference", "i:value", "value:value"]);
  });

});
