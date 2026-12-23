import type { PackageId, PackagePolicy } from "./model.js";
import { key, within } from "./paths.js";

export const policies: Record<PackageId, PackagePolicy> = {
  "edgetx-suite": {
    id: "edgetx-suite", name: "RFSuite for EdgeTX", system: "EdgeTX",
    repository: "wingflight/wingflight-lua-edgetx-suite",
    replaceTrees: [
      "SCRIPTS/RFSUITE/core", "SCRIPTS/TOOLS/rfsuite-core", "SCRIPTS/TOOLS/rfsuite",
      "WIDGETS/rfsuite", "WIDGETS/rfsuitesvc"
    ],
    mergeTrees: ["SOUNDS/rf", "TEMPLATES/5.Wingflight"],
    entryFiles: [
      "SCRIPTS/TOOLS/rfsuite.lua", "SCRIPTS/FUNCTIONS/rfsbg.lua",
      "WIDGETS/rfsuite/main.lua", "WIDGETS/rfsuitesvc/main.lua"
    ],
    protectedPaths: ["SCRIPTS/RFSUITE/user", "SCRIPTS/TOOLS/rfsuite.user"],
    requiredFiles: ["SCRIPTS/TOOLS/rfsuite.lua"]
  },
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
  if (policy.id === "edgetx-suite") {
    const versions = policy.replaceTrees.slice(0, 3).filter((dir) => names.has(key(dir + "/lib/version.lua")));
    if (versions.length !== 1) throw new Error("Suite archive must contain exactly one recognised core layout.");
    for (const dir of policy.replaceTrees.slice(0, 3)) {
      if (dir !== versions[0] && paths.some((path) => within(path, dir))) throw new Error("Suite archive mixes core layouts.");
    }
  }
}

/** The one folder of an Ethos ZIP that holds main.lua (names as `key()` gives them): the ZIP root,
 * rfsuite/ or scripts/wfsuite/; null when there is none or more than one. */
export function findEthosRoot(names: ReadonlySet<string>): string | null {
  const roots = ["", "rfsuite/", "scripts/wfsuite/"].filter((dir) => names.has(dir + "main.lua"));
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

/**
 * The EdgeTX a card's radio runs, held against what RFSuite for EdgeTX needs: below `floor` the suite
 * does not run, below `recommended` a newer EdgeTX is advised. Fixed here, they change with an
 * updater release; the desktop app holds the same numbers (standalone/core.py EDGETX_ADVICE).
 * The Wingflight Lua Scripts have no such numbers.
 */
export const edgetxAdvice = { packageId: "edgetx-suite", floor: "2.11.0", recommended: "2.12.6" } as const;
export type EdgetxLevel = "unsupported" | "older" | null;
/** A release version as EdgeTX writes it to RADIO/radio.yml (`semver: 2.12.6`); anything else (a
 * nightly, a release candidate, a custom build) is not compared and gets no advice. */
const edgetxVersion = (text: string | null): number[] | null => {
  const match = text?.match(/^(\d+)\.(\d+)\.(\d+)$/);
  return match ? match.slice(1).map(Number) : null;
};
const before = (a: number[], b: number[]) => {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};
export function edgetxLevel(firmware: string | null): EdgetxLevel {
  const found = edgetxVersion(firmware);
  if (!found) return null;
  if (before(found, edgetxVersion(edgetxAdvice.floor)!)) return "unsupported";
  return before(found, edgetxVersion(edgetxAdvice.recommended)!) ? "older" : null;
}
