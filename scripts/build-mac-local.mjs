#!/usr/bin/env node
// Local-only fork: build the Apple silicon app and gate it so macOS privacy grants survive the install.
//
//   OMB_MAC_SIGN_IDENTITY=<SHA-1 or name of a code-signing identity> node scripts/build-mac-local.mjs
//   node scripts/build-mac-local.mjs --adhoc        # no certificate; permissions must be re-added after every install
//
// Options: --installed <app> (default /Applications/OpenMausBot.app), --no-installed, --allow-regrant
// (accept the one-time move off an ad-hoc install), --skip-prepare (reuse the staged natives and bundles).
//
// Signing with the same certificate every time gives the app a designated requirement that does not
// change between builds, which is what macOS checks a stored grant against (see mac-signing-gate.mjs).
// The identity stays outside the repo: pass it through the environment.
import { spawn, execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { prepareSwiftPackage } from "./fork/swift-artifacts.mjs";
import { DEFAULT_INSTALLED_APP, exitCodeFor, formatReport, gate } from "./mac-signing-gate.mjs";

const execFileAsync = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const CANDIDATE_APP = join(root, "release", "mac-arm64", "OpenMausBot.app");
export const ENTITLEMENTS = join(root, "build", "entitlements.mac.plist");

/** The pnpm scripts run before electron-builder, in order: the same ones upstream's `package:mac` runs, so every helper
 * app it bundles (speech, pointer, the Mac widgets, cua-driver) is built and signed with this app. */
export const PREPARE_SCRIPTS = ["package:prepare", "build:speech", "build:pointer", "build:widgets", "build:cua"];

/** Parses `security find-identity -v -p codesigning` lines: `  1) <SHA-1> "<name>"`. */
export function parseIdentities(text) {
  return [...(text ?? "").matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s+"([^"]+)"(.*)$/gm)].map((match) => ({
    hash: match[1],
    name: match[2],
    team: /\(([A-Z0-9]{10})\)\s*$/.exec(match[2])?.[1] ?? null,
    invalid: /CSSMERR|expired|revoked/i.test(match[3]),
  }));
}

/** Picks exactly one valid identity whose hash or name matches `wanted`, or explains why it cannot. */
export function selectIdentity(identities, wanted) {
  const query = (wanted ?? "").trim();
  if (!query) throw new Error("OMB_MAC_SIGN_IDENTITY is not set. Set it to a code-signing identity's SHA-1 (security find-identity -v -p codesigning), or pass --adhoc.");
  const matches = identities.filter((identity) => !identity.invalid && (identity.hash === query.toUpperCase() || identity.name === query || identity.name.includes(query)));
  const unique = [...new Map(matches.map((identity) => [identity.hash, identity])).values()];
  if (unique.length === 0) throw new Error(`No valid code-signing identity matches ${JSON.stringify(query)}. It may be expired, revoked or missing from the login keychain.`);
  if (unique.length > 1) throw new Error(`${unique.length} identities match ${JSON.stringify(query)}; use the SHA-1 of the one to sign with: ${unique.map((identity) => identity.hash).join(", ")}`);
  return unique[0];
}

/** electron-builder arguments. A certificate build signs every nested binary with the same identity. */
export function electronBuilderArgs({ identityHash }) {
  return [
    "exec", "electron-builder", "--mac", "dir", "--arm64", "--publish", "never",
    `-c.mac.identity=${identityHash ?? "null"}`,
    "-c.mac.notarize=false",
  ];
}

export function parseArgs(argv) {
  const options = { adhoc: false, installedPath: DEFAULT_INSTALLED_APP, allowRegrant: false, skipPrepare: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--adhoc") options.adhoc = true;
    else if (arg === "--allow-regrant") options.allowRegrant = true;
    else if (arg === "--skip-prepare") options.skipPrepare = true;
    else if (arg === "--no-installed") options.installedPath = null;
    else if (arg === "--installed") {
      const next = argv[index + 1];
      if (!next || next.startsWith("--")) throw new Error("--installed needs a path");
      options.installedPath = resolve(next);
      index += 1;
    } else throw new Error(`Unknown argument ${arg}`);
  }
  return options;
}

function step(command, args, env = {}) {
  console.log(`\n$ ${command} ${args.join(" ")}`);
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
    child.on("error", reject);
    child.on("exit", (code, signal) => (code === 0 ? resolvePromise() : reject(new Error(`${command} ${args[0]} failed (${signal ?? `exit ${code}`})`))));
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (process.platform !== "darwin") throw new Error("build-mac-local builds the macOS app and runs only on macOS");

  let identity = null;
  if (!options.adhoc) {
    const { stdout } = await execFileAsync("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"]);
    identity = selectIdentity(parseIdentities(stdout), process.env.OMB_MAC_SIGN_IDENTITY);
    console.log(`Signing with ${identity.name} (${identity.hash})`);
  } else {
    console.log("Ad-hoc build: macOS will treat every build as a new app, so permissions must be re-added after each install.");
  }

  if (!options.skipPrepare) {
    await prepareSwiftPackage(join(root, "native", "pointer"));
    for (const script of PREPARE_SCRIPTS) await step("pnpm", [script]);
  }
  await step("pnpm", electronBuilderArgs({ identityHash: identity?.hash ?? null }), { CSC_IDENTITY_AUTO_DISCOVERY: "false" });
  if (!existsSync(CANDIDATE_APP)) throw new Error(`electron-builder finished but ${CANDIDATE_APP} is missing`);
  if (options.adhoc) {
    await step("/usr/bin/codesign", ["--force", "--deep", "--options", "runtime", "--entitlements", ENTITLEMENTS, "--sign", "-", CANDIDATE_APP]);
  }

  const result = await gate({ candidatePath: CANDIDATE_APP, installedPath: options.installedPath, expectedTeam: identity?.team ?? null });
  console.log(`\n${formatReport(result)}`);
  if (options.adhoc) console.log("Ad-hoc build: the permission gate above is advisory only.");
  process.exit(options.adhoc ? 0 : exitCodeFor(result, options));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`build-mac-local: ${error.message}`);
    process.exit(1);
  });
}
