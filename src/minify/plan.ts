import type { MinifyPlan } from "./types.js";

export function emptyMinifyPlan(): MinifyPlan {
  return {
    renames: [],
    removedRedundantParens: 0,
    normalizedLiterals: 0,
    foldedConstants: 0,
    removedUnused: 0,
  };
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
