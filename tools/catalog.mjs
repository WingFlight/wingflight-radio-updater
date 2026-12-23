import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { channelForTag, matchAsset, validateCatalog } from "../dist/app/catalog.js";
import { sha256 } from "../dist/app/hash.js";
import { policies } from "../dist/app/policies.js";
import { preparePackage } from "../dist/app/prepare.js";
import { asRelease, catalogueNotes, discoverOfficialAssets, downloadOfficialAsset, remoteCatalogue } from "../dist/app/github.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, "dist");
const cached = process.argv.includes("--cached");
const metadataOnly = process.argv.includes("--metadata-only");
if (cached && metadataOnly) throw new Error("Choose either cached packages or metadata-only mode.");
const locale = process.argv.find((arg) => arg.startsWith("--locale="))?.slice(9);
if (locale && !/^[a-z]{2}(?:-[a-z]{2})?$/.test(locale)) throw new Error("Invalid locale.");
const maxDeploymentBytes = 900 * 1024 * 1024;
const token = process.env.GITHUB_TOKEN;
const releases = [];
let deploymentBytes = 0;

const skipped = [];
let discovered = []; // the live listing, for the release notes

async function publish(release, bytes, { optional = false } = {}) {
  // Every release is offered, but an older one whose package does not fit today's layout
  // (or that would push the site past its size budget) is left out and named in the log.
  if (deploymentBytes + bytes.length > maxDeploymentBytes) {
    if (!optional) throw new Error("Catalogue exceeds the deployment size budget.");
    skipped.push(release.packageId + " " + release.tag + " " + release.language + ": size budget");
    return;
  }
  let prepared;
  try { prepared = await preparePackage(release, bytes); }
  catch (error) {
    if (!optional) throw error;
    skipped.push(release.packageId + " " + release.tag + " " + release.language + ": " + error.message);
    return;
  }
  deploymentBytes += bytes.length;
  const target = path.resolve(dist, release.file);
  if (!target.startsWith(path.resolve(dist, "packages") + path.sep)) throw new Error("Invalid package output path.");
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
  releases.push(release);
  console.log(release.packageId, release.tag, release.language, prepared.files.length + " files", release.sha256);
}

// The offline preview uses two assets captured and independently checked against
// GitHub's published release digests. It is not the scheduled release catalogue.
async function preview() {
  const sources = [
    { packageId: "lua-scripts", tag: "snapshot/0.0.46", asset: "wingflight-lua-edgetx-snapshot-0.0.46.zip", source: "wingflight-lua-edgetx-snapshot-0.0.46.zip", sha256: "a7008128eac35cbfc7e70af9e8f2a5ede83e10005eb4de56afcedcde72753037", githubAssetId: 898070425 },
    { packageId: "ethos-suite", tag: "snapshot/0.0.46", asset: "wingflight-lua-ethos-suite-0.0.46-en.zip", source: "wingflight-lua-ethos-suite-0.0.46-en.zip", sha256: "3e2efbce754e808a66bc2e7007188903e194759cf4e9472471b9e627cc2f6500", githubAssetId: 898071129 }
  ];
  for (const { source, ...metadata } of sources) {
    const bytes = await readFile(path.join(root, "packages", source));
    const { version, language } = matchAsset(metadata.packageId, metadata.tag, metadata.asset);
    const release = { ...metadata, version, language, channel: channelForTag(metadata.tag),
      file: "packages/" + metadata.packageId + "/" + metadata.asset, size: bytes.length };
    await publish(release, bytes);
  }
}

async function live() {
  // Only releases with a digest GitHub publishes, as the desktop app requires; newest first.
  const assets = await discoverOfficialAssets({ token, locale, requireDigest: true });
  discovered = assets;
  const newest = new Map();
  for (const asset of assets) if (!newest.has(asset.packageId + asset.channel)) newest.set(asset.packageId + asset.channel, asset.tag);
  // The newest of every package and channel goes in first, so older releases of one package
  // can never use up the budget another package's newest release needs.
  const ordered = [...assets.filter((a) => newest.get(a.packageId + a.channel) === a.tag),
    ...assets.filter((a) => newest.get(a.packageId + a.channel) !== a.tag)];
  for (const asset of ordered) {
    // Reuse a local output only when it matches the current published digest.
    let bytes;
    if (asset.digest) {
      try {
        const cachedBytes = await readFile(path.join(dist, asset.file));
        if (cachedBytes.length === asset.size && await sha256(cachedBytes) === asset.digest) bytes = cachedBytes;
      } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    const result = bytes ? { bytes, release: asRelease(asset, asset.digest) } : await downloadOfficialAsset(asset);
    // The newest of each channel must fit; older ones are offered when they do.
    await publish(result.release, result.bytes, { optional: newest.get(asset.packageId + asset.channel) !== asset.tag });
  }
  for (const line of skipped) console.log("left out:", line);
}

if (metadataOnly) {
  const assets = await discoverOfficialAssets({ token, locale, requireDigest: true });
  const catalog = remoteCatalogue(assets);
  await writeFile(path.join(dist, "catalog.json"), JSON.stringify(catalog, null, 2) + "\n");
  console.log("Catalogue:", catalog.releases.length, "official asset digests (metadata only)");
} else {
  if (cached) await preview();
  else await live();
  const catalog = validateCatalog({ format: 1, generatedAt: new Date().toISOString(), packages: Object.values(policies), releases,
    notes: catalogueNotes(discovered, releases) });
  await writeFile(path.join(dist, "catalog.json"), JSON.stringify(catalog, null, 2) + "\n");
  console.log("Catalogue:", catalog.releases.length, "verified assets,", deploymentBytes, "bytes");
}
