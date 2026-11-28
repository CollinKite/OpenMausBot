#!/usr/bin/env node
// Local-only fork: release gate that keeps macOS privacy grants across in-place upgrades.
//
// macOS stores each Accessibility, Screen Recording, Microphone and Speech Recognition grant
// with the app's designated requirement (DR) at the moment the person allowed it. On every
// later check it asks whether the code now at that bundle identifier still satisfies the
// stored requirement. An ad-hoc signature's DR is `cdhash H"…"`, a hash of that one build, so
// every rebuild fails the check and the grants silently stop working until re-added.
// A certificate-based DR (`identifier "com.openmausbot.app" and anchor apple generic … and
// certificate leaf[subject.OU] = "<team>"`) is the same for every build signed by that team.
//
// This gate compares a candidate build with the installed app using the same check:
// `codesign --verify -R=<installed DR> <candidate>`. Exit codes:
//   0  keeps-grants       every tracked component satisfies the installed requirement
//   2  one-time-regrant   the installed app is pinned to one build (ad-hoc); this install moves
//                         to a stable identity, so grants must be re-added once, never again
//   1  loses-grants       the candidate would drop grants, or is not fit to ship
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const BUNDLE_ID = "com.openmausbot.app";
export const DEFAULT_INSTALLED_APP = "/Applications/OpenMausBot.app";
export const CERT_EXPIRY_WARNING_DAYS = 30;
export const EXIT = Object.freeze({ "keeps-grants": 0, "loses-grants": 1, "one-time-regrant": 2 });

// Code macOS may hold a privacy grant for. The main app holds Accessibility and Screen
// Recording for the embedded cua-driver too (cua-driver runs as its child with
// --host-bundle-id); the driver is still tracked in case it is ever launched on its own.
export const TRACKED_COMPONENTS = Object.freeze([
  { name: "OpenMausBot", relativePath: "", grants: ["Accessibility", "Screen Recording", "Microphone"] },
  { name: "OpenMausBot Speech", relativePath: "Contents/Resources/OpenMausBot Speech.app", grants: ["Microphone", "Speech Recognition"] },
  { name: "cua-driver", relativePath: "Contents/Resources/cua-driver", grants: ["Accessibility", "Screen Recording"] },
]);

// Entitlements the main app needs under the hardened runtime; an ad-hoc `--deep` re-sign drops them.
export const REQUIRED_MAIN_ENTITLEMENTS = Object.freeze([
  "com.apple.security.cs.allow-jit",
  "com.apple.security.device.audio-input",
]);

const HARDENED_RUNTIME_FLAG = 0x10000;

export function parseDesignatedRequirement(text) {
  const match = /^(?:#\s*)?designated\s*=>\s*(.+)$/m.exec(text ?? "");
  return match ? match[1].trim() : null;
}

/** True when the requirement names one build's hash, so no other build can satisfy it. */
export function isPinnedToOneBuild(requirement) {
  return /\bcdhash\s+H"/.test(requirement ?? "");
}

export function teamFromRequirement(requirement) {
  return /certificate leaf\[subject\.OU\]\s*=\s*"?([A-Z0-9]{10})"?/.exec(requirement ?? "")?.[1] ?? null;
}

export function identifierFromRequirement(requirement) {
  return /\bidentifier\s+"([^"]+)"/.exec(requirement ?? "")?.[1] ?? null;
}

/** Pulls the fields the gate needs out of `codesign -dvvv` output (which codesign writes to stderr). */
export function parseCodesignDetails(text) {
  const field = (name) => new RegExp(`^${name}=(.*)$`, "m").exec(text ?? "")?.[1]?.trim() ?? null;
  const flags = /flags=0x([0-9a-f]+)(\([^)]*\))?/i.exec(text ?? "");
  const flagValue = flags ? Number.parseInt(flags[1], 16) : 0;
  const flagNames = flags?.[2] ?? "";
  const team = field("TeamIdentifier");
  return {
    identifier: field("Identifier"),
    teamId: team && team !== "not set" ? team : null,
    adhoc: field("Signature") === "adhoc" || /\badhoc\b/.test(flagNames),
    hardenedRuntime: (flagValue & HARDENED_RUNTIME_FLAG) !== 0,
    authorities: [...(text ?? "").matchAll(/^Authority=(.*)$/gm)].map((match) => match[1].trim()),
  };
}

export function parseEntitlementKeys(xml) {
  return [...(xml ?? "").matchAll(/<key>([^<]+)<\/key>\s*<true\s*\/>/g)].map((match) => match[1]);
}

/**
 * Decides whether installing `candidate` over `installed` keeps grants.
 * Each identity is { components: [{ name, present, designated, …details }], bundleId, … }.
 * `satisfies(componentName)` answers whether the candidate's copy satisfies the installed copy's DR.
 */
export function compareIdentities({ installed, candidate, satisfies, expectedTeam = null, now = new Date() }) {
  const problems = [];
  const warnings = [];
  const notes = [];

  if (candidate.bundleId !== BUNDLE_ID) {
    problems.push(`Candidate bundle identifier is ${JSON.stringify(candidate.bundleId)}, expected ${BUNDLE_ID}. macOS files grants under the bundle identifier.`);
  }

  for (const component of candidate.components) {
    if (!component.present) {
      problems.push(`${component.name} is missing from the candidate build.`);
      continue;
    }
    if (!component.designated) {
      problems.push(`${component.name} has no designated requirement; it is unsigned.`);
      continue;
    }
    if (component.adhoc || isPinnedToOneBuild(component.designated)) {
      problems.push(`${component.name} is ad-hoc signed (${component.designated}); its grants would break on the next build. Sign with a stable identity (OMB_MAC_SIGN_IDENTITY).`);
      continue;
    }
    const team = teamFromRequirement(component.designated);
    if (expectedTeam && team !== expectedTeam) {
      problems.push(`${component.name} is signed by team ${team ?? "(none)"}, expected ${expectedTeam}.`);
    }
    if (component.name === "OpenMausBot" && identifierFromRequirement(component.designated) !== BUNDLE_ID) {
      problems.push(`OpenMausBot's requirement identifier is ${JSON.stringify(identifierFromRequirement(component.designated))}, expected ${BUNDLE_ID}.`);
    }
  }

  const main = candidate.components.find((component) => component.name === "OpenMausBot");
  if (main?.present && main.designated && !main.adhoc) {
    if (!main.hardenedRuntime) problems.push("OpenMausBot is not signed with the hardened runtime.");
    const missing = REQUIRED_MAIN_ENTITLEMENTS.filter((key) => !(main.entitlements ?? []).includes(key));
    if (missing.length) problems.push(`OpenMausBot is missing entitlements: ${missing.join(", ")}.`);
  }

  if (candidate.certificateNotAfter) {
    const daysLeft = Math.floor((candidate.certificateNotAfter.getTime() - now.getTime()) / 86_400_000);
    if (daysLeft < 0) problems.push(`The signing certificate expired on ${candidate.certificateNotAfter.toISOString().slice(0, 10)}.`);
    else if (daysLeft <= CERT_EXPIRY_WARNING_DAYS) {
      warnings.push(`The signing certificate expires in ${daysLeft} days (${candidate.certificateNotAfter.toISOString().slice(0, 10)}). Renew it with the same Apple team so the requirement, and the grants, stay the same.`);
    }
  }

  let regrant = false;
  if (!installed) {
    notes.push("No installed app to compare with; this is a first install, so macOS will ask for each permission once.");
  } else {
    if (installed.bundleId !== BUNDLE_ID) {
      problems.push(`Installed bundle identifier is ${JSON.stringify(installed.bundleId)}, expected ${BUNDLE_ID}.`);
    }
    for (const installedComponent of installed.components) {
      if (!installedComponent.present || !installedComponent.designated) continue;
      const candidateComponent = candidate.components.find((component) => component.name === installedComponent.name);
      if (!candidateComponent?.present || !candidateComponent.designated) continue; // reported above
      if (satisfies(installedComponent.name)) continue;
      if (isPinnedToOneBuild(installedComponent.designated)) {
        regrant = true;
        notes.push(`${installedComponent.name}: the installed copy is pinned to one build (${installedComponent.designated}); ${installedComponent.grants.join(", ")} must be re-added once after this install.`);
      } else {
        problems.push(`${installedComponent.name}: the candidate does not satisfy the installed requirement, so ${installedComponent.grants.join(", ")} would stop working. Installed: ${installedComponent.designated} Candidate: ${candidateComponent.designated}`);
      }
    }
  }

  const status = problems.length ? "loses-grants" : regrant ? "one-time-regrant" : "keeps-grants";
  return { status, exitCode: EXIT[status], problems, warnings, notes };
}

async function run(command, args) {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, { maxBuffer: 16 * 1024 * 1024 });
    return { ok: true, stdout, stderr };
  } catch (error) {
    return { ok: false, stdout: error.stdout ?? "", stderr: error.stderr ?? String(error) };
  }
}

async function readBundleId(appPath) {
  const result = await run("/usr/bin/defaults", ["read", join(appPath, "Contents", "Info"), "CFBundleIdentifier"]);
  return result.ok ? result.stdout.trim() : null;
}

/** Leaf certificate expiry of a signed bundle, or null when it has none (ad-hoc) or openssl is unavailable. */
async function readCertificateNotAfter(codePath) {
  const directory = await mkdtemp(join(tmpdir(), "omb-signing-gate-"));
  try {
    const extracted = await run("/usr/bin/codesign", ["-d", `--extract-certificates=${join(directory, "cert")}`, codePath]);
    if (!extracted.ok || !(await readdir(directory)).includes("cert0")) return null;
    const dates = await run("/usr/bin/openssl", ["x509", "-inform", "DER", "-noout", "-enddate", "-in", join(directory, "cert0")]);
    const notAfter = /notAfter=(.+)/.exec(dates.stdout)?.[1];
    return notAfter ? new Date(notAfter) : null;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function readComponent(appPath, component) {
  const codePath = component.relativePath ? join(appPath, component.relativePath) : appPath;
  if (!existsSync(codePath)) return { ...component, codePath, present: false };
  const requirement = await run("/usr/bin/codesign", ["-d", "-r-", codePath]);
  const details = await run("/usr/bin/codesign", ["-dvvv", codePath]);
  const entitlements = await run("/usr/bin/codesign", ["-d", "--entitlements", ":-", codePath]);
  return {
    ...component,
    codePath,
    present: true,
    designated: parseDesignatedRequirement(`${requirement.stdout}\n${requirement.stderr}`),
    ...parseCodesignDetails(details.stderr || details.stdout),
    entitlements: parseEntitlementKeys(entitlements.stdout),
  };
}

export async function readAppIdentity(appPath) {
  if (!existsSync(appPath)) return null;
  const components = [];
  for (const component of TRACKED_COMPONENTS) components.push(await readComponent(appPath, component));
  return { appPath, bundleId: await readBundleId(appPath), components, certificateNotAfter: await readCertificateNotAfter(appPath) };
}

export async function verifySignatureIntact(appPath) {
  const result = await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", appPath]);
  return result.ok ? null : (result.stderr || result.stdout).trim();
}

/** The check macOS makes against a stored grant: does this code satisfy that requirement? */
export async function satisfiesRequirement(codePath, requirement) {
  return (await run("/usr/bin/codesign", ["--verify", `-R=${requirement}`, codePath])).ok;
}

export async function gate({ candidatePath, installedPath = DEFAULT_INSTALLED_APP, expectedTeam = null, now = new Date() }) {
  const candidate = await readAppIdentity(candidatePath);
  if (!candidate) {
    return { status: "loses-grants", exitCode: EXIT["loses-grants"], problems: [`No app at ${candidatePath}.`], warnings: [], notes: [], candidate: null, installed: null };
  }
  const installed = installedPath ? await readAppIdentity(installedPath) : null;
  const satisfied = new Map();
  for (const component of installed?.components ?? []) {
    const candidateComponent = candidate.components.find((entry) => entry.name === component.name);
    if (component.designated && candidateComponent?.present) {
      satisfied.set(component.name, await satisfiesRequirement(candidateComponent.codePath, component.designated));
    }
  }
  const result = compareIdentities({ installed, candidate, satisfies: (name) => satisfied.get(name) === true, expectedTeam, now });
  const broken = await verifySignatureIntact(candidatePath);
  if (broken) {
    result.problems.unshift(`The candidate's signature does not verify: ${broken}`);
    Object.assign(result, { status: "loses-grants", exitCode: EXIT["loses-grants"] });
  }
  return { ...result, candidate, installed };
}

export function formatReport(result) {
  const lines = [];
  const headline = {
    "keeps-grants": "KEEPS GRANTS: installing this build keeps Accessibility, Screen Recording, Microphone and Speech Recognition.",
    "one-time-regrant": "ONE-TIME RE-GRANT: the installed app is ad-hoc signed, so its grants are pinned to that one build. After this install, re-add the permissions once; later builds keep them.",
    "loses-grants": "BLOCKED: this build would lose macOS permissions or is not fit to install.",
  }[result.status];
  lines.push(headline);
  for (const component of result.candidate?.components ?? []) {
    const installed = result.installed?.components.find((entry) => entry.name === component.name);
    lines.push(`  ${component.name}`);
    lines.push(`    candidate: ${component.present ? component.designated ?? "(unsigned)" : "(missing)"}`);
    if (result.installed) lines.push(`    installed: ${installed?.present ? installed.designated ?? "(unsigned)" : "(missing)"}`);
  }
  for (const problem of result.problems) lines.push(`  problem: ${problem}`);
  for (const warning of result.warnings) lines.push(`  warning: ${warning}`);
  for (const note of result.notes) lines.push(`  note: ${note}`);
  return lines.join("\n");
}

export function parseArgs(argv) {
  const options = { candidatePath: null, installedPath: DEFAULT_INSTALLED_APP, expectedTeam: process.env.OMB_MAC_SIGN_TEAM || null, allowRegrant: false, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) throw new Error(`${arg} needs a value`);
      index += 1;
      return next;
    };
    if (arg === "--candidate") options.candidatePath = resolve(value());
    else if (arg === "--installed") options.installedPath = resolve(value());
    else if (arg === "--no-installed") options.installedPath = null;
    else if (arg === "--team") options.expectedTeam = value();
    else if (arg === "--allow-regrant") options.allowRegrant = true;
    else if (arg === "--json") options.json = true;
    else throw new Error(`Unknown argument ${arg}`);
  }
  if (!options.candidatePath) throw new Error("--candidate <path to OpenMausBot.app> is required");
  return options;
}

/** --allow-regrant turns the one-time move off an ad-hoc install into a pass; nothing else is softened. */
export function exitCodeFor(result, { allowRegrant }) {
  return result.status === "one-time-regrant" && allowRegrant ? 0 : result.exitCode;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`mac-signing-gate: ${error.message}`);
    process.exit(1);
  }
  if (process.platform !== "darwin") {
    console.error("mac-signing-gate: macOS only");
    process.exit(1);
  }
  const result = await gate(options);
  if (options.json) {
    console.log(JSON.stringify({ status: result.status, problems: result.problems, warnings: result.warnings, notes: result.notes }, null, 2));
  } else {
    console.log(formatReport(result));
  }
  process.exit(exitCodeFor(result, options));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
