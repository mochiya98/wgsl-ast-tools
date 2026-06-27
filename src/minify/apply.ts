import { reindexModule, type Module } from "../ast.js";
import {
  NameSource,
  collectGlobalBlockedNames,
  renameFunctionLocals,
} from "./naming.js";
import { emptyMinifyPlan } from "./plan.js";
import {
  foldConstantsModule,
  normalizeLiteralsModule,
  removeParensModule,
} from "./transforms.js";
import type { MinifyOptions, MinifyPlan } from "./types.js";

export function applyMinify(ast: Module, options: MinifyOptions): MinifyPlan {
  const plan = emptyMinifyPlan();
  const globalBlocked = collectGlobalBlockedNames(ast);
  const nameSource = new NameSource();

  if (options.renameLocals ?? true) {
    for (const d of ast.declarations)
      if (d.kind === "FunctionDecl")
        renameFunctionLocals(d, nameSource, globalBlocked, plan);
  }

  if (options.foldConstants ?? true) {
    plan.foldedConstants += foldConstantsModule(ast);
  }

  if (options.normalizeLiterals ?? true) {
    plan.normalizedLiterals += normalizeLiteralsModule(ast);
  }

  if (options.removeRedundantParens ?? true) {
    plan.removedRedundantParens += removeParensModule(ast);
  }

  reindexModule(ast);
  return plan;
}

export function addMinifyPlan(into: MinifyPlan, from: MinifyPlan): void {
  into.renames.push(...from.renames);
  into.removedRedundantParens += from.removedRedundantParens;
  into.normalizedLiterals += from.normalizedLiterals;
  into.foldedConstants += from.foldedConstants;
}
