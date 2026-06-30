import { reindexModule, type Module } from "../ast.js";
import {
  NameSource,
  collectGlobalBlockedNames,
  renameFunctionLocals,
} from "./naming.js";
import {
  removeEmptyBlockStatementsModule,
  simplifyConstantControlFlowModule,
} from "./control-flow.js";
import { emptyMinifyPlan } from "./plan.js";
import { removeUnusedModule, type RemoveUnusedOptions } from "./unused.js";
import {
  foldConstantsModule,
  normalizeLiteralsModule,
  removeParensModule,
} from "./transforms.js";
import type { MinifyOptions, MinifyPlan } from "./types.js";

export interface ApplyMinifyContext {
  removeUnused?: RemoveUnusedOptions | false;
}

interface MinifyPassContext {
  readonly globalBlocked: ReadonlySet<string>;
  readonly nameSource: NameSource;
  readonly removeUnused: RemoveUnusedOptions | false | undefined;
}

interface MinifyPass {
  readonly name: keyof MinifyOptions | "removeUnusedCleanup";
  readonly enabled: (options: MinifyOptions, ctx: MinifyPassContext) => boolean;
  readonly run: (
    ast: Module,
    options: MinifyOptions,
    plan: MinifyPlan,
    ctx: MinifyPassContext,
  ) => void;
}

function removeUnusedCleanupEnabled(
  options: MinifyOptions,
  ctx: MinifyPassContext,
): boolean {
  return (options.removeUnused ?? true) && ctx.removeUnused !== false;
}

const MINIFY_PASSES = [
  {
    name: "renameLocals",
    enabled: (options) => options.renameLocals ?? true,
    run(ast, _options, plan, ctx) {
      for (const d of ast.declarations) {
        if (d.kind === "FunctionDecl")
          renameFunctionLocals(d, ctx.nameSource, ctx.globalBlocked, plan);
      }
    },
  },
  {
    name: "foldConstants",
    enabled: (options) => options.foldConstants ?? true,
    run(ast, options, plan, ctx) {
      plan.foldedConstants += foldConstantsModule(ast, {
        allowLongerRemovableConditionFolds: removeUnusedCleanupEnabled(
          options,
          ctx,
        ),
      });
    },
  },
  {
    name: "normalizeLiterals",
    enabled: (options) => options.normalizeLiterals ?? true,
    run(ast, _options, plan) {
      plan.normalizedLiterals += normalizeLiteralsModule(ast);
    },
  },
  {
    name: "removeRedundantParens",
    enabled: (options) => options.removeRedundantParens ?? true,
    run(ast, _options, plan) {
      plan.removedRedundantParens += removeParensModule(ast);
    },
  },
  {
    name: "removeUnusedCleanup",
    enabled: removeUnusedCleanupEnabled,
    run(ast, options, plan, ctx) {
      const pruneTopLevelUnused = options.keepTopLevelUnused === false;
      plan.removedUnused += simplifyConstantControlFlowModule(ast);
      plan.removedUnused += removeUnusedModule(ast, {
        pruneTopLevel: pruneTopLevelUnused,
        pruneRootLocals: true,
        ...(ctx.removeUnused ?? {}),
      });
      removeEmptyBlockStatementsModule(ast);
    },
  },
] satisfies readonly MinifyPass[];

export function applyMinify(
  ast: Module,
  options: MinifyOptions,
  context: ApplyMinifyContext = {},
): MinifyPlan {
  const plan = emptyMinifyPlan();
  const passContext: MinifyPassContext = {
    globalBlocked: collectGlobalBlockedNames(ast),
    nameSource: new NameSource(),
    removeUnused: context.removeUnused,
  };

  for (const pass of MINIFY_PASSES) {
    if (pass.enabled(options, passContext))
      pass.run(ast, options, plan, passContext);
  }

  reindexModule(ast);
  return plan;
}

export function addMinifyPlan(into: MinifyPlan, from: MinifyPlan): void {
  into.renames.push(...from.renames);
  into.removedRedundantParens += from.removedRedundantParens;
  into.normalizedLiterals += from.normalizedLiterals;
  into.foldedConstants += from.foldedConstants;
  into.removedUnused += from.removedUnused;
}
