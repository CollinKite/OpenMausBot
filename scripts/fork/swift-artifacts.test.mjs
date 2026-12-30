import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";
import { binaryArtifacts, cacheName, fetchArtifact, limited, prepareSwiftPackage } from "./swift-artifacts.mjs";

const body = Buffer.from("0123456789".repeat(1000));
const checksum = createHash("sha256").update(body).digest("hex");
const ranges = [];
let server;
let url;
let cache;

beforeAll(async () => {
  cache = mkdtempSync(join(tmpdir(), "omb-swift-cache-"));
  server = createServer((request, response) => {
    ranges.push(request.headers.range ?? null);
    const from = Number(/bytes=(\d+)-/.exec(request.headers.range ?? "")?.[1] ?? 0);
    response.writeHead(from ? 206 : 200, from ? { "content-range": `bytes ${from}-${body.length - 1}/${body.length}` } : {});
    response.end(body.subarray(from));
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  url = `http://127.0.0.1:${server.address().port}/Thing.xcframework.zip`;
});

afterAll(async () => {
  server.close();
  await removeTempDir(cache);
});

describe.skipIf(process.platform === "win32")("swift artifacts", () => {
  it("names the cache file as SwiftPM does and reads only remote binary targets", () => {
    expect(cacheName("https://example.com/v1.2/A-b.zip")).toBe("https___example_com_v1_2_A_b_zip");
    expect(binaryArtifacts({ targets: [{ type: "binary", url: "u", checksum: "c" }, { type: "binary", path: "p" }, { type: "regular" }] })).toEqual([{ url: "u", checksum: "c" }]);
  });

  it("resumes a partial download, then finds it cached", async () => {
    const file = join(cache, "artifacts", cacheName(url));
    mkdirSync(join(cache, "artifacts"), { recursive: true });
    writeFileSync(`${file}.partial`, body.subarray(0, 4000));
    expect(await fetchArtifact({ url, checksum }, cache, { log: () => {} })).toBe("downloaded");
    expect(ranges).toEqual(["bytes=4000-"]);
    expect(readFileSync(file)).toEqual(body);
    expect(await fetchArtifact({ url, checksum }, cache, { log: () => {} })).toBe("cached");
    expect(ranges).toHaveLength(1);
  });

  it("refuses a download whose checksum differs", async () => {
    await expect(fetchArtifact({ url: `${url}?bad`, checksum: "0".repeat(64) }, cache, { attempts: 2, log: () => {} })).rejects.toThrow(/checksum mismatch/);
  });

  it("still resolves the package when an artifact cannot be fetched", async () => {
    const bin = join(cache, "bin");
    const manifest = JSON.stringify({ targets: [{ type: "binary", url: `${url}?gone`, checksum: "0".repeat(64) }] });
    mkdirSync(bin);
    writeFileSync(join(bin, "swift"), `#!/bin/sh\ncase "$*" in *dump-package) echo '${manifest}' ;; *) echo "$*" > '${cache}/resolved' ;; esac\n`, { mode: 0o755 });
    vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
    try {
      await prepareSwiftPackage(cache, { cachePath: cache, log: () => {} });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(readFileSync(join(cache, "resolved"), "utf8")).toMatch(/ resolve$/m);
  });

  it("kills a command and its children at the time limit", async () => {
    const started = Date.now();
    await expect(limited("sh", ["-c", "sleep 30 & sleep 30"], { timeoutMs: 300, capture: true })).rejects.toThrow(/did not finish/);
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});
