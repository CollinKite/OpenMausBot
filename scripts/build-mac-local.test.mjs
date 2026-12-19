import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PREPARE_SCRIPTS, electronBuilderArgs, parseArgs, parseIdentities, selectIdentity } from "./build-mac-local.mjs";

const A = "6329A639990F01DCC578E0E583491CE08916FBAF";
const B = "A37FBF2B042A5112F076ED06263BFC081BCD949B";
const C = "E3E5620A3AC38944A2589027C9DEB8439EEBD494";
const D = "F4621C1868AE4421BFB3860D32DD1E69AEC9488B";
const OUTPUT = `
  1) ${A} "Developer ID Application: Example Person (ABCDE12345)"
  2) ${B} "Apple Development: Example Person (XYZ1234567)"
  3) ${C} "Apple Development: example@example.com (XYZ1234567)" (CSSMERR_TP_CERT_EXPIRED)
  4) ${D} "Apple Distribution: Example Person (ABCDE12345)"
     4 valid identities found
`;

describe("parseIdentities", () => {
  it("reads hash, name, team and validity", () => {
    const identities = parseIdentities(OUTPUT);
    expect(identities).toHaveLength(4);
    expect(identities[0]).toEqual({ hash: A, name: "Developer ID Application: Example Person (ABCDE12345)", team: "ABCDE12345", invalid: false });
    expect(identities[2].invalid).toBe(true);
  });

  it("returns nothing for empty output", () => {
    expect(parseIdentities("     0 valid identities found")).toEqual([]);
    expect(parseIdentities(undefined)).toEqual([]);
  });
});

describe("selectIdentity", () => {
  const identities = parseIdentities(OUTPUT);

  it("selects by SHA-1 in either case", () => {
    expect(selectIdentity(identities, A).hash).toBe(A);
    expect(selectIdentity(identities, ` ${A.toLowerCase()} `).hash).toBe(A);
  });

  it("selects by full or unique partial name", () => {
    expect(selectIdentity(identities, "Developer ID Application: Example Person (ABCDE12345)").hash).toBe(A);
    expect(selectIdentity(identities, "Developer ID Application").hash).toBe(A);
  });

  it("refuses an unset identity", () => {
    expect(() => selectIdentity(identities, undefined)).toThrow(/OMB_MAC_SIGN_IDENTITY is not set/);
    expect(() => selectIdentity(identities, "  ")).toThrow(/not set/);
  });

  it("refuses an ambiguous name", () => {
    expect(() => selectIdentity(identities, "Example Person")).toThrow(/3 identities match/);
  });

  it("refuses an expired or unknown identity", () => {
    expect(() => selectIdentity(identities, C)).toThrow(/No valid code-signing identity/);
    expect(() => selectIdentity(identities, "Nobody")).toThrow(/No valid code-signing identity/);
  });
});

describe("electronBuilderArgs", () => {
  it("signs with the chosen hash and never notarizes or publishes", () => {
    expect(electronBuilderArgs({ identityHash: A })).toEqual([
      "exec", "electron-builder", "--mac", "dir", "--arm64", "--publish", "never", `-c.mac.identity=${A}`, "-c.mac.notarize=false",
    ]);
  });

  it("turns signing off for an ad-hoc build", () => {
    expect(electronBuilderArgs({ identityHash: null })).toContain("-c.mac.identity=null");
  });
});

describe("parseArgs", () => {
  it("defaults to a certificate build gated against the installed app", () => {
    expect(parseArgs([])).toEqual({ adhoc: false, installedPath: "/Applications/OpenMausBot.app", allowRegrant: false, skipPrepare: false });
  });

  it("reads every flag", () => {
    expect(parseArgs(["--adhoc", "--allow-regrant", "--skip-prepare", "--installed", "/tmp/Old.app"])).toEqual({ adhoc: true, installedPath: "/tmp/Old.app", allowRegrant: true, skipPrepare: true });
    expect(parseArgs(["--no-installed"]).installedPath).toBeNull();
  });

  it("rejects bad arguments", () => {
    expect(() => parseArgs(["--installed"])).toThrow(/needs a path/);
    expect(() => parseArgs(["--installed", "--adhoc"])).toThrow(/needs a path/);
    expect(() => parseArgs(["--sign"])).toThrow(/Unknown argument/);
  });
});

describe("PREPARE_SCRIPTS", () => {
  const scripts = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts;

  it("runs the same build steps, in the same order, as upstream's package:mac before electron-builder", () => {
    const upstream = scripts["package:mac"].split("&&").map((part) => part.trim()).filter((part) => part.startsWith("pnpm "))
      .map((part) => part.replace(/^pnpm (run )?/, ""));
    expect(PREPARE_SCRIPTS).toEqual(upstream);
  });

  it("builds the Pointer helper that electron-builder bundles", () => {
    expect(PREPARE_SCRIPTS).toContain("build:pointer");
    expect(readFileSync(new URL("../electron-builder.yml", import.meta.url), "utf8")).toContain("from: electron/resources/OpenMausBot Pointer.app");
  });

  it("builds the Mac widgets before electron-builder, whose afterSign hook signs them into the app", () => {
    expect(PREPARE_SCRIPTS.indexOf("build:widgets")).toBeGreaterThan(-1);
    expect(readFileSync(new URL("../electron-builder.yml", import.meta.url), "utf8")).toMatch(/^afterSign: \.\/scripts\/after-sign-widgets\.mjs$/m);
  });

  it("names only scripts package.json defines", () => {
    for (const script of PREPARE_SCRIPTS) expect(scripts, script).toHaveProperty([script]);
  });
});
