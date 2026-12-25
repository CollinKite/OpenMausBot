#!/usr/bin/env node
// Local-only fork: put a Swift package's binary artifacts in SwiftPM's shared cache, then resolve it under a time limit.
// SwiftPM's own artifact download reports no progress and has no time limit.
//
//   node scripts/fork/swift-artifacts.mjs [--package-path native/pointer] [--cache-path <SwiftPM cache>]
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const SWIFTPM_CACHE = join(homedir(), "Library", "Caches", "org.swift.swiftpm");
const MINUTE = 60_000;

/** The file name SwiftPM looks for under <cache>/artifacts: the URL as a C99 identifier. */
export function cacheName(url) {
  return url.replace(/[^A-Za-z0-9_]/g, "_").replace(/^[0-9]/, "_");
}

/** The downloadable binary targets of one `swift package dump-package`. */
export function binaryArtifacts(manifest) {
  return manifest.targets.filter((target) => target.type === "binary" && target.url).map(({ url, checksum }) => ({ url, checksum }));
}

/** Runs a command in its own process group and kills the group at the limit. */
export function limited(command, args, { timeoutMs, capture = false, cwd }) {
  return new Promise((done, reject) => {
    const child = spawn(command, args, { cwd, detached: true, stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    const kill = () => {
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ }
    };
    const interrupted = () => {
      kill();
      process.exit(130);
    };
    process.once("SIGINT", interrupted);
    process.once("SIGTERM", interrupted);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    const chunks = [];
    child.stdout?.on("data", (chunk) => chunks.push(chunk));
    const settle = () => {
      clearTimeout(timer);
      process.removeListener("SIGINT", interrupted);
      process.removeListener("SIGTERM", interrupted);
    };
    child.on("error", (error) => {
      settle();
      reject(error);
    });
    child.on("close", (code, signal) => {
      settle();
      if (code === 0 && !timedOut) return done(Buffer.concat(chunks).toString());
      const why = timedOut ? `did not finish in ${timeoutMs / 1000}s` : `failed (${signal ?? `exit ${code}`})`;
      reject(Object.assign(new Error(`${command} ${why}`), { code }));
    });
  });
}

async function sha256(file) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

const matches = async (file, checksum) => existsSync(file) && (await sha256(file)) === checksum;

/** Downloads one artifact into the cache unless it is there; a partial file is resumed. */
export async function fetchArtifact({ url, checksum }, cachePath, { attempts = 5, attemptMs = 15 * MINUTE, log = console.log } = {}) {
  const directory = join(cachePath, "artifacts");
  const file = join(directory, cacheName(url));
  if (await matches(file, checksum)) return "cached";
  mkdirSync(directory, { recursive: true });
  const partial = `${file}.partial`;
  let failure;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (await matches(partial, checksum)) break;
    log(`downloading ${url} (attempt ${attempt} of ${attempts})`);
    try {
      // A transfer under 10 KB/s for a minute is stuck; -C - takes up where the last attempt stopped.
      await limited("curl", ["-fL", "--silent", "--show-error", "--connect-timeout", "30", "--speed-limit", "10240", "--speed-time", "60", "-C", "-", "-o", partial, url], { timeoutMs: attemptMs });
      if (await matches(partial, checksum)) break;
      failure = new Error("checksum mismatch");
      rmSync(partial, { force: true });
    } catch (error) {
      failure = error;
      // curl 33: the server will not resume.
      if (error.code === 33) rmSync(partial, { force: true });
    }
    log(`download failed: ${failure.message}`);
  }
  if (!(await matches(partial, checksum))) throw new Error(`could not download ${url}: ${failure?.message}`);
  renameSync(partial, file);
  return "downloaded";
}

/** The root manifest and each pinned dependency's, without cloning their history or fetching their artifacts. */
async function manifests(packagePath, log) {
  const dump = async (path) => JSON.parse(await limited("swift", ["package", "--package-path", path, "dump-package"], { timeoutMs: 2 * MINUTE, capture: true }));
  const found = [await dump(packagePath)];
  const resolved = join(packagePath, "Package.resolved");
  const pins = existsSync(resolved) ? JSON.parse(readFileSync(resolved, "utf8")).pins : [];
  for (const pin of pins.filter((entry) => entry.kind === "remoteSourceControl")) {
    const checkout = mkdtempSync(join(tmpdir(), "omb-swift-manifest-"));
    const git = (...args) => limited("git", ["-C", checkout, ...args], { timeoutMs: 2 * MINUTE, capture: true });
    try {
      await git("init", "-q");
      await git("remote", "add", "origin", pin.location);
      await git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", pin.state.revision);
      await git("checkout", "-q", "FETCH_HEAD", "--", ":(glob)Package*.swift");
      found.push(await dump(checkout));
    } catch (error) {
      log(`could not read the manifest of ${pin.identity}: ${error.message}`);
    } finally {
      rmSync(checkout, { recursive: true, force: true });
    }
  }
  return found;
}

export async function prepareSwiftPackage(packagePath, { cachePath = SWIFTPM_CACHE, resolveMs = 10 * MINUTE, log = console.log } = {}) {
  const artifacts = (await manifests(packagePath, log)).flatMap(binaryArtifacts);
  for (const artifact of artifacts) {
    try {
      const how = await fetchArtifact(artifact, cachePath, { log });
      log(`${how}: ${artifact.url.split("/").pop()}`);
    } catch (error) {
      log(`${error.message}; leaving it to SwiftPM`);
    }
  }
  const args = ["package", "--package-path", packagePath, "--cache-path", cachePath, "--only-use-versions-from-resolved-file", "resolve"];
  for (let attempt = 1; ; attempt += 1) {
    log(`\n$ swift ${args.join(" ")}`);
    try {
      await limited("swift", args, { timeoutMs: resolveMs });
      return;
    } catch (error) {
      if (attempt === 2) {
        throw new Error(`Swift packages of ${packagePath} did not resolve in two attempts: ${error.message}. Check the network and ${join(cachePath, "artifacts")}.`);
      }
      log(`${error.message}; trying once more`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { "package-path": { type: "string", default: "native/pointer" }, "cache-path": { type: "string" } } });
  prepareSwiftPackage(resolve(values["package-path"]), values["cache-path"] ? { cachePath: resolve(values["cache-path"]) } : {}).catch((error) => {
    console.error(`swift-artifacts: ${error.message}`);
    process.exit(1);
  });
}
