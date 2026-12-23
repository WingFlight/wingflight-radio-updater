import type { PackageId, PackagePolicy } from "./model.js";
import { key, within } from "./paths.js";

export const policies: Record<PackageId, PackagePolicy> = {
  "lua-scripts": {
    id: "lua-scripts", name: "Wingflight Lua Scripts", system: "EdgeTX",
    repository: "WingFlight/wingflight-lua-edgetx",
    replaceTrees: ["SCRIPTS/WF", "WIDGETS/WfStats", "WIDGETS/WfTool"],
    mergeTrees: [],
    entryFiles: [
      "SCRIPTS/TOOLS/wf.lua", "SCRIPTS/FUNCTIONS/wfbg.lua",
      "WIDGETS/WfStats/main.lua", "WIDGETS/WfTool/main.lua"
    ],
    protectedPaths: ["SCRIPTS/WF/settings.lua"],
    requiredFiles: ["SCRIPTS/WF/wf.lua", "SCRIPTS/TOOLS/wf.lua"]
  },
  "ethos-suite": {
    id: "ethos-suite", name: "Wingflight Suite for Ethos", system: "Ethos",
    repository: "WingFlight/wingflight-lua-ethos-suite",
    replaceTrees: ["scripts/wfsuite"], mergeTrees: [],
    entryFiles: ["scripts/wfsuite/main.lua"], protectedPaths: [],
    requiredFiles: ["scripts/wfsuite/main.lua"]
  }
};

export function policyFor(id: unknown): PackagePolicy {
  if (typeof id !== "string" || !Object.hasOwn(policies, id)) throw new Error("Unknown package.");
  return policies[id as PackageId];
}
export const protectedPath = (policy: PackagePolicy, path: string) =>
  policy.protectedPaths.some((protectedFile) => within(path, protectedFile));
export const isEntry = (policy: PackagePolicy, path: string) =>
  policy.entryFiles.some((entry) => key(entry) === key(path));
export const isOwned = (policy: PackagePolicy, path: string) =>
  policy.replaceTrees.some((tree) => key(path) !== key(tree) && within(path, tree)) || isEntry(policy, path);
export const isAllowed = (policy: PackagePolicy, path: string) =>
  !protectedPath(policy, path) && (isOwned(policy, path) || policy.mergeTrees.some((tree) => key(path) !== key(tree) && within(path, tree)));

export function validatePackagePaths(policy: PackagePolicy, paths: readonly string[]): void {
  const names = new Set(paths.map(key));
  for (const path of paths) {
    if (!isAllowed(policy, path) || key(path).endsWith(".luac")) throw new Error("File outside the permitted package layout: " + path);
  }
  for (const required of policy.requiredFiles) {
    if (!names.has(key(required))) throw new Error("Package lacks " + required);
  }
}

/** The one folder of an Ethos ZIP that holds main.lua (names as `key()` gives them): the ZIP root,
 * wfsuite/ or scripts/wfsuite/; null when there is none or more than one. */
export function findEthosRoot(names: ReadonlySet<string>): string | null {
  const roots = ["", "wfsuite/", "scripts/wfsuite/"].filter((dir) => names.has(dir + "main.lua"));
  return roots.length === 1 ? roots[0] : null;
}

/**
 * The packages a ZIP's layout matches: those whose required files it holds, after the same root
 * folder normalisation the installer applies to that package (an Ethos ZIP's package root becomes
 * scripts/wfsuite/). The same rule as the desktop app (standalone/core.py detect_packages).
 */
export function detectPackages(paths: readonly string[]): PackageId[] {
  const names = new Set(paths.map(key));
  return Object.values(policies).filter((policy) => {
    let present = names;
    if (policy.id === "ethos-suite") {
      const root = findEthosRoot(names);
      if (root === null) return false;
      present = new Set([...names].filter((name) => name.startsWith(root)).map((name) => key("scripts/wfsuite/" + name.slice(root.length))));
    }
    return policy.requiredFiles.every((required) => present.has(key(required)));
  }).map((policy) => policy.id);
}
