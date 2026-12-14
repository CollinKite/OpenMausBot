// Fork test: the universal Pointer helper keeps both slices when SwiftPM reports one bin path for every architecture.
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ exec: [], copies: [] }));

vi.mock("node:child_process", () => ({
  execFile: vi.fn(),
  execFileSync: vi.fn((command, args) => {
    calls.exec.push([command, ...args]);
    if (command === "swift" && args.includes("--show-bin-path")) return Buffer.from("/scratch/out/Products/Release\n");
    if (command === "lipo" && args[0] === "-archs") return Buffer.from("x86_64 arm64\n");
    return Buffer.from("");
  }),
}));

vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal()),
  copyFileSync: vi.fn((from, to) => {
    calls.copies.push([from, to]);
    calls.exec.push(["copy", from, to]);
  }),
  mkdirSync: vi.fn(),
  rmSync: vi.fn(),
}));

const { buildPointerHelper, pointerHelperBinary } = await import("./build-pointer-helper.mjs");
const shared = path.join("/scratch/out/Products/Release", "pointer-helper");

beforeEach(() => {
  calls.exec.length = 0;
  calls.copies.length = 0;
});

describe("buildPointerHelper (release)", () => {
  it("copies each architecture's binary aside before building the next", () => {
    buildPointerHelper();
    const steps = calls.exec.filter(([command]) => command === "swift" || command === "copy").map(([command, ...args]) =>
      command === "copy" ? `copy ${path.basename(args[1])}` : `swift ${args.includes("--show-bin-path") ? "bin-path" : "build"} ${args[args.indexOf("--arch") + 1]}`);
    expect(steps.slice(0, 6)).toEqual([
      "swift build arm64", "swift bin-path arm64", "copy pointer-helper-arm64",
      "swift build x86_64", "swift bin-path x86_64", "copy pointer-helper-x86_64",
    ]);
  });

  it("joins two distinct slices with lipo", () => {
    buildPointerHelper();
    const create = calls.exec.find(([command, flag]) => command === "lipo" && flag === "-create");
    expect(create).toEqual(["lipo", "-create", `${shared}-arm64`, `${shared}-x86_64`, "-output", pointerHelperBinary]);
  });

  it("pins the resolved package versions", () => {
    buildPointerHelper();
    const builds = calls.exec.filter(([command]) => command === "swift");
    for (const call of builds) expect(call).toContain("--only-use-versions-from-resolved-file");
  });
});

describe("buildPointerHelper (development)", () => {
  it("builds this Mac's architecture once and copies the binary straight into the bundle", () => {
    buildPointerHelper({ development: true });
    expect(calls.exec.some(([command, ...args]) => command === "swift" && args.includes("--arch"))).toBe(false);
    expect(calls.exec.some(([command]) => command === "lipo")).toBe(false);
    expect(calls.copies).toContainEqual([shared, pointerHelperBinary]);
  });
});
