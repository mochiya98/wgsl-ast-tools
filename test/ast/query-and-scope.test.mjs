import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  astKindsForCategory,
  astScopeEdgeSpec,
  bindingOf,
  isBindingNode,
  isReferenceNode,
  isRemovableTopLevelDeclKind,
  isTypeReference,
  isValueReference,
  moduleIndexForDecl,
  moduleListForDecl,
  parse,
  referenceOf,
} from "../../dist/es/index.js";
import { createAstScopeResolver } from "../../dist/es/internal/ast-scope-resolver.js";

const block = (statements = []) => ({ kind: "BlockStmt", statements });
const boolLit = (value = "true") => ({ kind: "LiteralExpr", literalKind: "bool", value });
const ident = (name) => ({ kind: "IdentExpr", name });
const namedType = (name) => ({ kind: "NamedType", name, typeParams: [] });

function edgeCtx(parent, field, child, scope) {
  return {
    parent,
    child,
    field,
    role: "block",
    depth: 1,
    scope,
    childScope: scope,
    removable: false,
    spec: { role: "block", field },
    edgeMeta: { role: "block", field },
    skip() {},
    replace() {},
    remove() {},
    splice() {},
    stop() {},
  };
}

describe("AST query helpers", () => {
  test("schema helpers expose category membership and child-kind scope fallback", () => {
    const statementKinds = astKindsForCategory("stmt");

    assert.ok(statementKinds.includes("BlockStmt"));
    assert.ok(statementKinds.includes("VarDecl"));
    assert.ok(statementKinds.includes("LexicalDecl"));
    assert.equal(statementKinds.includes("NamedType"), false);
    assert.deepEqual(astScopeEdgeSpec("StructDecl", "attributes", "Attribute"), { kind: "attribute" });
    assert.equal(astScopeEdgeSpec("FunctionDecl", "params", "Parameter"), undefined);
  });

  test("classify bindings, references, module indexes and DCE-removable declarations", () => {
    const ast = parse(`
      enable f16;
      diagnostic(off, derivative_uniformity);
      alias MyInt = i32;
      struct S { value: MyInt, }
      @group(0) @binding(0) var<private> global: MyInt;
      override size: i32 = 1;
      const top: i32 = size;
      fn main(p: MyInt) -> MyInt {
        var local: MyInt = p;
        return local;
      }
      const_assert(true);
    `);

    assert.deepEqual(bindingOf(ast.aliases[0]), { node: ast.aliases[0], name: "MyInt", namespace: "type" });
    assert.deepEqual(bindingOf(ast.structs[0].members[0]), { node: ast.structs[0].members[0], name: "value", namespace: "field" });
    assert.deepEqual(bindingOf(ast.functions[0]), { node: ast.functions[0], name: "main", namespace: "value" });
    assert.deepEqual(referenceOf(ast.aliases[0].type), { node: ast.aliases[0].type, name: "i32", namespace: "type" });
    assert.deepEqual(referenceOf(ast.values[0].init), { node: ast.values[0].init, name: "size", namespace: "value" });

    assert.equal(bindingOf(boolLit()), undefined);
    assert.equal(bindingOf({ ...ast.functions[0], name: 42 }), undefined);
    assert.equal(referenceOf(boolLit()), undefined);
    assert.equal(referenceOf({ kind: "IdentExpr", name: null }), undefined);

    assert.equal(isBindingNode(ast.globalVars[0]), true);
    assert.equal(isBindingNode(boolLit()), false);
    assert.equal(isReferenceNode(ast.values[0].type), true);
    assert.equal(isReferenceNode(ast.values[0]), false);

    assert.equal(moduleListForDecl(ast.enables[0]), "enables");
    assert.equal(moduleListForDecl(ast.diagnostics[0]), "diagnostics");
    assert.equal(moduleListForDecl(ast.declarations.at(-1)), undefined);
    assert.deepEqual(moduleIndexForDecl(ast, ast.globalVars[0]), { declarations: 4, list: "globalVars", index: 0 });
    assert.deepEqual(moduleIndexForDecl(ast, ast.declarations.at(-1)), { declarations: 8 });
    assert.deepEqual(moduleIndexForDecl(ast, { kind: "ConstAssertDecl", condition: boolLit() }), { declarations: -1 });
    assert.deepEqual(moduleIndexForDecl(ast, { ...ast.functions[0], name: "detached" }), { declarations: -1, list: "functions", index: -1 });

    assert.equal(isRemovableTopLevelDeclKind("StructDecl"), true);
    assert.equal(isRemovableTopLevelDeclKind("OverrideDecl"), false);
    assert.equal(isRemovableTopLevelDeclKind("EnableDecl"), false);
    assert.equal(isRemovableTopLevelDeclKind("NotADecl"), false);

    assert.equal(isValueReference(ident("x")), true);
    assert.equal(isValueReference(namedType("i32")), false);
    assert.equal(isTypeReference(namedType("i32")), true);
    assert.equal(isTypeReference(ident("x")), false);
  });
});

describe("AST scope resolver", () => {
  test("creates node scopes only for schema scope boundaries", () => {
    const events = [];
    const resolver = createAstScopeResolver({
      createChildScope(parent, reason, node, ctx) {
        const scope = { id: events.length + 1, parent, reason, node: node.kind, field: ctx.field };
        events.push(scope);
        return scope;
      },
    });
    const root = { id: 0 };
    const stmtBlock = block();

    assert.equal(resolver.scopeForNode(ident("x"), { role: "root", depth: 0, scope: root }), root);
    assert.equal(resolver.scopeForNode(stmtBlock, { role: "root", depth: 0, scope: root }).reason, "block");
    assert.equal(events.length, 1);
  });

  test("can suppress a root block scope", () => {
    const resolver = createAstScopeResolver({
      createChildScope(parent, reason) {
        return { parent, reason };
      },
    }, { scopeRootBlock: false });
    const root = { id: 0 };

    assert.equal(resolver.scopeForNode(block(), { role: "root", depth: 0, scope: root }), root);
  });

  test("uses function-body and loop-edge scopes instead of double-creating block scopes", () => {
    const events = [];
    const resolver = createAstScopeResolver({
      createChildScope(parent, reason, node, ctx) {
        const scope = { id: events.length + 1, parent, reason, node: node.kind, field: ctx.field };
        events.push(scope);
        return scope;
      },
    });
    const root = { id: 0 };
    const body = block();
    const fn = { kind: "FunctionDecl", name: "main", attributes: [], params: [], returnAttrs: [], body };

    const edge = resolver.scopeForEdge(edgeCtx(fn, "body", body, root));
    assert.equal(edge.spec.kind, "functionBody");
    assert.equal(edge.scope.reason, "functionBody");
    assert.equal(resolver.scopeForNode(body, { parent: fn, field: "body", role: "block", depth: 1, scope: edge.scope }), edge.scope);
    assert.deepEqual(events.map((event) => event.reason), ["functionBody"]);
  });

  test("parents loop continuing scopes from the loop body scope, including cached sibling scope reuse", () => {
    const events = [];
    const resolver = createAstScopeResolver({
      createChildScope(parent, reason, node, ctx) {
        const scope = { id: events.length + 1, parent, reason, node: node.kind, field: ctx.field };
        events.push(scope);
        return scope;
      },
    });
    const root = { id: 0 };
    const loop = { kind: "LoopStmt", body: block(), continuing: block() };

    const firstContinuing = resolver.scopeForEdge(edgeCtx(loop, "continuing", loop.continuing, root));
    assert.equal(firstContinuing.spec.kind, "loopContinuing");
    assert.equal(firstContinuing.scope.reason, "loopContinuing");
    assert.equal(firstContinuing.scope.parent.reason, "loopBody");
    assert.equal(firstContinuing.scope.parent.field, "body");

    const secondContinuing = resolver.scopeForEdge(edgeCtx(loop, "continuing", loop.continuing, root));
    assert.equal(secondContinuing.scope.parent, firstContinuing.scope.parent);
    assert.deepEqual(events.map((event) => event.reason), ["loopBody", "loopContinuing", "loopContinuing"]);
  });

  test("falls back to the child scope when a parentScopeFrom sibling is not node-like", () => {
    const resolver = createAstScopeResolver({
      createChildScope(parent, reason, node) {
        return { parent, reason, node: node.kind };
      },
    });
    const root = { id: 0 };
    const malformedLoop = { kind: "LoopStmt", body: null, continuing: block() };

    const continuing = resolver.scopeForEdge(edgeCtx(malformedLoop, "continuing", malformedLoop.continuing, root));
    assert.equal(continuing.scope.reason, "loopContinuing");
    assert.equal(continuing.scope.parent, root);
  });
});
