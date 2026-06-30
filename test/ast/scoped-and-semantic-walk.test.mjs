import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  createScopedWalkVisitor,
  createSemanticWalkVisitor,
  deriveExpressionContext,
  parse,
  semanticRootScope,
  walk,
} from "../../dist/es/index.js";

const ident = (name) => ({ kind: "IdentExpr", name });
const block = (statements = []) => ({ kind: "BlockStmt", statements });
const exprStmt = (expr) => ({ kind: "ExprStmt", expr });

function scopeLabel(scope) {
  return scope?.label ?? scope?.reason ?? String(scope);
}

describe("createScopedWalkVisitor", () => {
  test("declares function parameters and statement bindings while reporting references", () => {
    const ast = parse(`
      @compute @workgroup_size(1)
      fn main(p: i32) {
        var local: i32 = p;
        let copy: i32 = local;
      }
    `);
    const root = { label: "root" };
    const createdScopes = [];
    const declarations = [];
    const references = [];
    const overrideEvents = [];

    const visitor = createScopedWalkVisitor({
      createChildScope(parent, reason, node, ctx) {
        const scope = { label: `${scopeLabel(parent)}/${reason}:${createdScopes.length}`, parent, reason, node: node.kind, field: ctx.field };
        createdScopes.push(scope);
        return scope;
      },
      declare(node, scope) {
        declarations.push(`${node.name}@${scope.reason}`);
      },
      onReference(node, scope, ctx) {
        references.push(`${node.kind}:${node.name}@${scopeLabel(scope)}:${ctx.field ?? "root"}`);
      },
    }, {
      enter(node, ctx) {
        if (node.kind === "FunctionDecl") overrideEvents.push(`enter:${ctx.role}:${node.name}`);
      },
      scope(node, _ctx, scope) {
        if (node.kind === "BlockStmt") overrideEvents.push(`scope:${scope.reason}`);
      },
      edge(ctx, scope) {
        if (ctx.parent.kind === "FunctionDecl" && ctx.field === "body") overrideEvents.push(`edge:${scope.reason}`);
      },
      leave(node, ctx) {
        if (node.kind === "VarDecl" || node.kind === "LexicalDecl") overrideEvents.push(`leave:${ctx.role}:${node.name}`);
      },
    });

    walk(ast, visitor, { scope: root });

    assert.deepEqual(
      createdScopes.map((scope) => `${scope.reason}:${scope.node}:${scope.field}`),
      ["attribute:Attribute:attributes", "attribute:Attribute:attributes", "functionBody:BlockStmt:body"],
    );
    assert.deepEqual(declarations, ["p@functionBody", "local@functionBody", "copy@functionBody"]);
    assert.ok(references.includes("NamedType:i32@root:type"));
    assert.ok(references.includes("IdentExpr:p@root/functionBody:2:init"));
    assert.ok(references.includes("IdentExpr:local@root/functionBody:2:init"));
    assert.deepEqual(overrideEvents, [
      "enter:decl:main",
      "edge:functionBody",
      "scope:functionBody",
      "leave:stmt:local",
      "leave:stmt:copy",
    ]);
  });

  test("allows scoped visitor scope and edge overrides to replace traversal scope", () => {
    const rootScope = { label: "root" };
    const blockOverride = { label: "blockOverride" };
    const edgeOverride = { label: "edgeOverride" };
    const references = [];

    walk(block([exprStmt(ident("x"))]), createScopedWalkVisitor({
      createChildScope(parent, reason) {
        return { label: `${scopeLabel(parent)}/${reason}`, parent, reason };
      },
      onReference(node, scope) {
        references.push(`${node.name}@${scope.label}`);
      },
    }, {
      scope(node, _ctx, scoped) {
        if (node.kind === "BlockStmt") {
          assert.equal(scoped.label, "root/block");
          return blockOverride;
        }
      },
      edge(ctx, scope) {
        if (ctx.parent.kind === "ExprStmt" && ctx.field === "expr") {
          assert.equal(scope, blockOverride);
          return edgeOverride;
        }
      },
    }), { scope: rootScope });

    assert.deepEqual(references, ["x@edgeOverride"]);
  });

  test("works when optional scoped hooks are omitted", () => {
    assert.doesNotThrow(() => {
      walk(block([exprStmt(ident("unused"))]), createScopedWalkVisitor({
        createChildScope(parent) {
          return parent;
        },
      }), { scope: "root" });
    });
  });
});

describe("createSemanticWalkVisitor", () => {
  test("reports lexical scopes, bindings, references, indexes and custom expression contexts", () => {
    const ast = parse(`
      fn main(p: i32) {
        let x: i32 = foo(p, p);
      }
    `);
    const scopeCreates = [];
    const scopeEnters = [];
    const scopeLeaves = [];
    const bindings = [];
    const references = [];

    walk(ast, createSemanticWalkVisitor({
      createChildScope(parent, reason, node, ctx) {
        scopeCreates.push(`${parent}:${reason}:${node.kind}:${ctx.field ?? "root"}:${ctx.lexical}:${ctx.exprContext}`);
        if (reason === "functionBody") return `${parent}/${reason}`;
      },
      onScopeEnter(scope, reason, node, ctx) {
        scopeEnters.push(`${scope}:${reason}:${node.kind}:${ctx.field ?? "root"}:${ctx.exprContext}`);
      },
      onScopeLeave(scope, reason, node, ctx) {
        scopeLeaves.push(`${scope}:${reason}:${node.kind}:${ctx.field ?? "root"}:${ctx.exprContext}`);
      },
      onBinding(binding, ctx) {
        bindings.push(`${binding.name}:${binding.namespace}:${ctx.lexical}:${ctx.exprContext}:${ctx.field ?? "root"}`);
      },
      onReference(ref, ctx) {
        references.push(`${ref.name}:${ref.namespace}:${ctx.lexical}:${ctx.exprContext}:${ctx.field ?? "root"}:${ctx.index ?? "-"}`);
      },
      expressionContext(edge) {
        if (edge.parent.kind === "CallExpr" && edge.field === "args" && edge.index === 1) return "storageBase";
      },
    }), { scope: semanticRootScope("root") });

    assert.deepEqual(scopeCreates, ["root:functionBody:BlockStmt:body:root:value"]);
    assert.deepEqual(scopeEnters, ["root/functionBody:functionBody:BlockStmt:body:value"]);
    assert.deepEqual(scopeLeaves, ["root/functionBody:functionBody:BlockStmt:body:value"]);
    assert.ok(bindings.includes("main:value:root:value:declarations"));
    assert.ok(bindings.includes("p:value:root:value:params"));
    assert.ok(bindings.includes("x:value:root/functionBody:value:statements"));
    assert.ok(references.includes("i32:type:root:value:type:-"));
    assert.ok(references.includes("foo:value:root/functionBody:callee:callee:-"));
    assert.ok(references.includes("p:value:root/functionBody:value:args:0"));
    assert.ok(references.includes("p:value:root/functionBody:storageBase:args:1"));
  });

  test("supports default hooks and explicit root expression context", () => {
    assert.deepEqual(semanticRootScope("lex", "callee"), { lexical: "lex", exprContext: "callee" });
    assert.doesNotThrow(() => {
      walk(block([exprStmt(ident("value"))]), createSemanticWalkVisitor(), {
        scope: semanticRootScope(undefined, "storageReference"),
      });
    });
  });
});

describe("deriveExpressionContext", () => {
  test("prioritizes explicit roles and storage-reference propagation metadata", () => {
    assert.equal(deriveExpressionContext({ exprRole: "callee", propagatesStorageReference: true }, "storageReference"), "callee");
    assert.equal(deriveExpressionContext({ propagatesStorageReference: true }, "storageReference"), "storageReference");
    assert.equal(deriveExpressionContext({ propagatesStorageReference: true, storageReferencePropagation: "storageBase" }, "storageReference"), "storageBase");
    assert.equal(deriveExpressionContext({ propagatesStorageReference: true }, "value"), "value");
    assert.equal(deriveExpressionContext({}, "storageReference"), "value");
  });
});
