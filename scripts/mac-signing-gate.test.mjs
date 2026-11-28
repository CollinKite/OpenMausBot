import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  BUNDLE_ID,
  CERT_EXPIRY_WARNING_DAYS,
  REQUIRED_MAIN_ENTITLEMENTS,
  TRACKED_COMPONENTS,
  compareIdentities,
  exitCodeFor,
  formatReport,
  gate,
  identifierFromRequirement,
  isPinnedToOneBuild,
  parseArgs,
  parseCodesignDetails,
  parseDesignatedRequirement,
  parseEntitlementKeys,
  satisfiesRequirement,
  teamFromRequirement,
} from "./mac-signing-gate.mjs";

const teamRequirement = (identifier, team) =>
  `identifier "${identifier}" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = "${team}"`;
const IDENTIFIERS = { OpenMausBot: BUNDLE_ID, "OpenMausBot Speech": `${BUNDLE_ID}.speech-helper`, "cua-driver": "cua-driver" };

function signedApp(team, overrides = {}) {
  return {
    bundleId: BUNDLE_ID,
    certificateNotAfter: null,
    components: TRACKED_COMPONENTS.map((component) => ({
      ...component,
      present: true,
      designated: teamRequirement(IDENTIFIERS[component.name], team),
      adhoc: false,
      hardenedRuntime: true,
      entitlements: [...REQUIRED_MAIN_ENTITLEMENTS],
      ...overrides[component.name],
    })),
  };
}

function adhocApp(seed = "a") {
  return {
    bundleId: BUNDLE_ID,
    certificateNotAfter: null,
    components: TRACKED_COMPONENTS.map((component, index) => ({
      ...component,
      present: true,
      designated: `cdhash H"${seed.repeat(39)}${index}"`,
      adhoc: true,
      hardenedRuntime: false,
      entitlements: [],
    })),
  };
}

const always = () => true;
const never = () => false;

describe("requirement parsing", () => {
  it("reads the designated requirement with or without the comment marker", () => {
    expect(parseDesignatedRequirement('Executable=/x\n# designated => cdhash H"ab"\n')).toBe('cdhash H"ab"');
    expect(parseDesignatedRequirement(`designated => ${teamRequirement(BUNDLE_ID, "ABCDE12345")}`)).toBe(teamRequirement(BUNDLE_ID, "ABCDE12345"));
    expect(parseDesignatedRequirement("code object is not signed at all")).toBeNull();
    expect(parseDesignatedRequirement(undefined)).toBeNull();
  });

  it("flags requirements pinned to one build, including multi-hash ones", () => {
    expect(isPinnedToOneBuild('cdhash H"dd3267a8846337b2389cb4db627e88157d466f73"')).toBe(true);
    expect(isPinnedToOneBuild('cdhash H"c0" or cdhash H"a7"')).toBe(true);
    expect(isPinnedToOneBuild(teamRequirement(BUNDLE_ID, "ABCDE12345"))).toBe(false);
    expect(isPinnedToOneBuild('identifier "x" and certificate leaf = H"0123"')).toBe(false);
    expect(isPinnedToOneBuild(null)).toBe(false);
  });

  it("extracts team and identifier", () => {
    expect(teamFromRequirement(teamRequirement(BUNDLE_ID, "2EB8RVJQHU"))).toBe("2EB8RVJQHU");
    expect(teamFromRequirement('cdhash H"ab"')).toBeNull();
    expect(identifierFromRequirement(teamRequirement(BUNDLE_ID, "2EB8RVJQHU"))).toBe(BUNDLE_ID);
    expect(identifierFromRequirement('cdhash H"ab"')).toBeNull();
  });

  it("parses ad-hoc codesign details", () => {
    const details = parseCodesignDetails([
      "Identifier=com.openmausbot.app",
      "CodeDirectory v=20400 size=300 flags=0x2(adhoc) hashes=3+3 location=embedded",
      "Signature=adhoc",
      "TeamIdentifier=not set",
    ].join("\n"));
    expect(details).toMatchObject({ identifier: BUNDLE_ID, teamId: null, adhoc: true, hardenedRuntime: false, authorities: [] });
  });

  it("parses certificate codesign details with the hardened runtime", () => {
    const details = parseCodesignDetails([
      "Identifier=com.openmausbot.app",
      "CodeDirectory v=20500 size=400 flags=0x10000(runtime) hashes=3+7 location=embedded",
      "Authority=Developer ID Application: Example (ABCDE12345)",
      "Authority=Developer ID Certification Authority",
      "Authority=Apple Root CA",
      "TeamIdentifier=ABCDE12345",
    ].join("\n"));
    expect(details).toMatchObject({ teamId: "ABCDE12345", adhoc: false, hardenedRuntime: true });
    expect(details.authorities).toHaveLength(3);
  });

  it("treats an ad-hoc runtime signature as ad-hoc", () => {
    expect(parseCodesignDetails("flags=0x10002(adhoc,runtime)")).toMatchObject({ adhoc: true, hardenedRuntime: true });
  });

  it("reads only true entitlement keys", () => {
    const xml = "<plist><dict><key>com.apple.security.cs.allow-jit</key><true/><key>off</key><false/><key>com.apple.security.device.audio-input</key>\n<true />\n</dict></plist>";
    expect(parseEntitlementKeys(xml)).toEqual(["com.apple.security.cs.allow-jit", "com.apple.security.device.audio-input"]);
    expect(parseEntitlementKeys("")).toEqual([]);
  });
});

describe("compareIdentities", () => {
  it("keeps grants when every component satisfies the installed requirement", () => {
    const result = compareIdentities({ installed: signedApp("ABCDE12345"), candidate: signedApp("ABCDE12345"), satisfies: always, expectedTeam: "ABCDE12345" });
    expect(result).toMatchObject({ status: "keeps-grants", exitCode: 0, problems: [] });
  });

  it("asks for a one-time re-grant when moving off an ad-hoc install", () => {
    const result = compareIdentities({ installed: adhocApp(), candidate: signedApp("ABCDE12345"), satisfies: never });
    expect(result.status).toBe("one-time-regrant");
    expect(result.exitCode).toBe(2);
    expect(result.problems).toEqual([]);
    expect(result.notes.join("\n")).toMatch(/Accessibility, Screen Recording/);
    expect(result.notes).toHaveLength(TRACKED_COMPONENTS.length);
  });

  it("blocks a candidate signed by a different team than the installed app (the upstream-to-fork switch)", () => {
    const result = compareIdentities({ installed: signedApp("993D98NH4J"), candidate: signedApp("ABCDE12345"), satisfies: never });
    expect(result.status).toBe("loses-grants");
    expect(result.problems.filter((problem) => problem.includes("would stop working"))).toHaveLength(TRACKED_COMPONENTS.length);
  });

  it("blocks an ad-hoc candidate even with nothing installed", () => {
    const result = compareIdentities({ installed: null, candidate: adhocApp("b"), satisfies: never });
    expect(result.status).toBe("loses-grants");
    expect(result.problems[0]).toMatch(/ad-hoc signed/);
  });

  it("blocks an ad-hoc candidate over an ad-hoc install (every rebuild breaks grants)", () => {
    const result = compareIdentities({ installed: adhocApp("a"), candidate: adhocApp("b"), satisfies: never });
    expect(result.status).toBe("loses-grants");
  });

  it("blocks a component flagged ad-hoc even if its requirement text looks stable", () => {
    const candidate = signedApp("ABCDE12345", { "cua-driver": { adhoc: true } });
    expect(compareIdentities({ installed: null, candidate, satisfies: always }).status).toBe("loses-grants");
  });

  it("blocks a changed bundle identifier on either side", () => {
    expect(compareIdentities({ installed: null, candidate: { ...signedApp("ABCDE12345"), bundleId: "com.example.other" }, satisfies: always }).problems.join()).toMatch(/bundle identifier/);
    expect(compareIdentities({ installed: { ...signedApp("ABCDE12345"), bundleId: null }, candidate: signedApp("ABCDE12345"), satisfies: always }).status).toBe("loses-grants");
  });

  it("blocks a main-app requirement that names another identifier", () => {
    const candidate = signedApp("ABCDE12345", { OpenMausBot: { designated: teamRequirement("com.openmausbot.dev", "ABCDE12345") } });
    expect(compareIdentities({ installed: null, candidate, satisfies: always }).problems.join()).toMatch(/requirement identifier/);
  });

  it("blocks missing and unsigned components", () => {
    const missing = signedApp("ABCDE12345", { "OpenMausBot Speech": { present: false } });
    expect(compareIdentities({ installed: signedApp("ABCDE12345"), candidate: missing, satisfies: always }).problems).toEqual(["OpenMausBot Speech is missing from the candidate build."]);
    const unsigned = signedApp("ABCDE12345", { "cua-driver": { designated: null } });
    expect(compareIdentities({ installed: null, candidate: unsigned, satisfies: always }).problems.join()).toMatch(/cua-driver has no designated requirement/);
  });

  it("blocks a team other than the expected one", () => {
    const result = compareIdentities({ installed: null, candidate: signedApp("ZZZZZ99999"), satisfies: always, expectedTeam: "ABCDE12345" });
    expect(result.problems).toHaveLength(TRACKED_COMPONENTS.length);
    expect(result.problems[0]).toMatch(/team ZZZZZ99999, expected ABCDE12345/);
  });

  it("blocks a team-less certificate when a team is expected, but accepts it otherwise", () => {
    const selfSigned = 'identifier "com.openmausbot.app" and certificate leaf = H"0123456789abcdef"';
    const candidate = signedApp("ABCDE12345", Object.fromEntries(TRACKED_COMPONENTS.map(({ name }) => [name, { designated: selfSigned }])));
    expect(compareIdentities({ installed: null, candidate, satisfies: always, expectedTeam: "ABCDE12345" }).status).toBe("loses-grants");
    expect(compareIdentities({ installed: null, candidate, satisfies: always }).status).toBe("keeps-grants");
  });

  it("blocks a main app without the hardened runtime or its entitlements", () => {
    const noRuntime = signedApp("ABCDE12345", { OpenMausBot: { hardenedRuntime: false } });
    expect(compareIdentities({ installed: null, candidate: noRuntime, satisfies: always }).problems).toEqual(["OpenMausBot is not signed with the hardened runtime."]);
    const noMic = signedApp("ABCDE12345", { OpenMausBot: { entitlements: ["com.apple.security.cs.allow-jit"] } });
    expect(compareIdentities({ installed: null, candidate: noMic, satisfies: always }).problems).toEqual(["OpenMausBot is missing entitlements: com.apple.security.device.audio-input."]);
  });

  it("ignores runtime and entitlements on helpers", () => {
    const candidate = signedApp("ABCDE12345", { "cua-driver": { hardenedRuntime: false, entitlements: [] } });
    expect(compareIdentities({ installed: null, candidate, satisfies: always }).status).toBe("keeps-grants");
  });

  it("fails an expired certificate and warns before expiry", () => {
    const now = new Date("2026-11-27T00:00:00Z");
    const at = (days) => ({ ...signedApp("ABCDE12345"), certificateNotAfter: new Date(now.getTime() + days * 86_400_000) });
    expect(compareIdentities({ installed: null, candidate: at(-1), satisfies: always, now }).problems.join()).toMatch(/expired on 2026-11-26/);
    const soon = compareIdentities({ installed: null, candidate: at(CERT_EXPIRY_WARNING_DAYS), satisfies: always, now });
    expect(soon.status).toBe("keeps-grants");
    expect(soon.warnings.join()).toMatch(/expires in 30 days/);
    expect(compareIdentities({ installed: null, candidate: at(CERT_EXPIRY_WARNING_DAYS + 1), satisfies: always, now }).warnings).toEqual([]);
  });

  it("notes a first install", () => {
    const result = compareIdentities({ installed: null, candidate: signedApp("ABCDE12345"), satisfies: never });
    expect(result.status).toBe("keeps-grants");
    expect(result.notes.join()).toMatch(/first install/);
  });

  it("skips components the installed app did not have", () => {
    const installed = signedApp("ABCDE12345", { "OpenMausBot Speech": { present: false } });
    const satisfies = (name) => name !== "OpenMausBot Speech";
    expect(compareIdentities({ installed, candidate: signedApp("ABCDE12345"), satisfies }).status).toBe("keeps-grants");
  });

  it("reports a single unsatisfied stable component as a loss, not a re-grant", () => {
    const satisfies = (name) => name !== "cua-driver";
    const result = compareIdentities({ installed: signedApp("ABCDE12345"), candidate: signedApp("ABCDE12345"), satisfies });
    expect(result.status).toBe("loses-grants");
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatch(/^cua-driver:/);
  });

  it("prefers a loss over a re-grant when both happen", () => {
    const installed = adhocApp();
    installed.components[0] = { ...installed.components[0], designated: teamRequirement(BUNDLE_ID, "993D98NH4J"), adhoc: false };
    expect(compareIdentities({ installed, candidate: signedApp("ABCDE12345"), satisfies: never }).status).toBe("loses-grants");
  });
});

describe("exit codes and arguments", () => {
  it("softens only the one-time re-grant", () => {
    expect(exitCodeFor({ status: "one-time-regrant", exitCode: 2 }, { allowRegrant: true })).toBe(0);
    expect(exitCodeFor({ status: "one-time-regrant", exitCode: 2 }, { allowRegrant: false })).toBe(2);
    expect(exitCodeFor({ status: "loses-grants", exitCode: 1 }, { allowRegrant: true })).toBe(1);
    expect(exitCodeFor({ status: "keeps-grants", exitCode: 0 }, { allowRegrant: false })).toBe(0);
  });

  it("parses arguments", () => {
    expect(parseArgs(["--candidate", "/tmp/A.app"])).toMatchObject({ candidatePath: "/tmp/A.app", installedPath: "/Applications/OpenMausBot.app", allowRegrant: false });
    expect(parseArgs(["--candidate", "/tmp/A.app", "--no-installed", "--team", "ABCDE12345", "--allow-regrant", "--json"])).toMatchObject({ installedPath: null, expectedTeam: "ABCDE12345", allowRegrant: true, json: true });
    expect(() => parseArgs([])).toThrow(/--candidate/);
    expect(() => parseArgs(["--candidate"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--candidate", "--json"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--candidate", "/tmp/A.app", "--nope"])).toThrow(/Unknown argument/);
  });

  it("formats each verdict with a plain headline", () => {
    const base = { problems: [], warnings: [], notes: [], candidate: signedApp("ABCDE12345"), installed: null };
    expect(formatReport({ ...base, status: "keeps-grants" })).toMatch(/^KEEPS GRANTS/);
    expect(formatReport({ ...base, status: "one-time-regrant" })).toMatch(/^ONE-TIME RE-GRANT/);
    const blocked = formatReport({ ...base, status: "loses-grants", problems: ["x"], candidate: null });
    expect(blocked).toMatch(/^BLOCKED/);
    expect(blocked).toContain("problem: x");
  });
});

// Real codesign: build throwaway bundles shaped like OpenMausBot and run the check macOS runs on a stored grant.
const onMac = process.platform === "darwin";
const signingIdentity = process.env.OMB_MAC_SIGN_IDENTITY?.trim();
const temporary = [];
afterAll(() => {
  for (const directory of temporary) fs.rmSync(directory, { recursive: true, force: true });
});

function plist(identifier, executable, version) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${identifier}</string>
<key>CFBundleExecutable</key><string>${executable}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${version}</string>
</dict></plist>`;
}

function makeBundle(directory, identifier, executable, version) {
  fs.mkdirSync(path.join(directory, "Contents", "MacOS"), { recursive: true });
  fs.writeFileSync(path.join(directory, "Contents", "Info.plist"), plist(identifier, executable, version));
  fs.copyFileSync("/usr/bin/true", path.join(directory, "Contents", "MacOS", executable));
}

/** A fixture app; `version` changes the contents so each build hashes differently, like a real rebuild. */
function buildFixture(version, identity) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omb-signing-fixture-"));
  temporary.push(root);
  const app = path.join(root, "OpenMausBot.app");
  makeBundle(app, BUNDLE_ID, "OpenMausBot", version);
  const resources = path.join(app, "Contents", "Resources");
  makeBundle(path.join(resources, "OpenMausBot Speech.app"), `${BUNDLE_ID}.speech-helper`, "OpenMausBot Speech", version);
  fs.copyFileSync("/usr/bin/true", path.join(resources, "cua-driver"));
  fs.writeFileSync(path.join(resources, "build.txt"), version);
  const entitlements = path.join(root, "entitlements.plist");
  fs.writeFileSync(entitlements, `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict>${REQUIRED_MAIN_ENTITLEMENTS.map((key) => `<key>${key}</key><true/>`).join("")}</dict></plist>`);
  // The test setup points HOME at a throwaway folder; codesign finds the login keychain through the real one.
  const env = { ...process.env, HOME: os.userInfo().homedir };
  const sign = (target, extra = []) => execFileSync("/usr/bin/codesign", ["--force", "--sign", identity, "--options", "runtime", "--timestamp=none", ...extra, target], { stdio: "pipe", env });
  sign(path.join(resources, "cua-driver"), ["--identifier", "cua-driver"]);
  sign(path.join(resources, "OpenMausBot Speech.app"));
  sign(app, ["--entitlements", entitlements]);
  return app;
}

describe.runIf(onMac)("gate on real ad-hoc signatures", () => {
  it("reproduces the lost-grant bug: a rebuilt ad-hoc app does not satisfy the previous build's requirement", async () => {
    const first = buildFixture("1.0.0", "-");
    const second = buildFixture("1.0.1", "-");
    const firstRequirement = parseDesignatedRequirement(execFileSync("/usr/bin/codesign", ["-d", "-r-", first], { encoding: "utf8" }));
    expect(isPinnedToOneBuild(firstRequirement)).toBe(true);
    expect(await satisfiesRequirement(first, firstRequirement)).toBe(true);
    expect(await satisfiesRequirement(second, firstRequirement)).toBe(false);

    const result = await gate({ candidatePath: second, installedPath: first });
    expect(result.status).toBe("loses-grants");
    expect(exitCodeFor(result, { allowRegrant: true })).toBe(1);
  });

  it("blocks a missing candidate and a candidate whose seal is broken", async () => {
    expect((await gate({ candidatePath: "/nonexistent/OpenMausBot.app", installedPath: null })).problems[0]).toMatch(/No app at/);
    const app = buildFixture("1.0.2", "-");
    fs.writeFileSync(path.join(app, "Contents", "Resources", "build.txt"), "tampered");
    expect((await gate({ candidatePath: app, installedPath: null })).problems[0]).toMatch(/does not verify/);
  });
});

describe.runIf(onMac && signingIdentity)("gate on real certificate signatures (OMB_MAC_SIGN_IDENTITY)", () => {
  it("keeps grants across rebuilds signed by the same identity", async () => {
    const first = buildFixture("2.0.0", signingIdentity);
    const second = buildFixture("2.0.1", signingIdentity);
    const result = await gate({ candidatePath: second, installedPath: first });
    expect(result.problems).toEqual([]);
    expect(result.status).toBe("keeps-grants");
    for (const component of result.installed.components) {
      expect(isPinnedToOneBuild(component.designated)).toBe(false);
    }
    expect(result.candidate.certificateNotAfter).toBeInstanceOf(Date);
  });

  it("moves an ad-hoc install to the stable identity with a one-time re-grant", async () => {
    const result = await gate({ candidatePath: buildFixture("3.0.1", signingIdentity), installedPath: buildFixture("3.0.0", "-") });
    expect(result.status).toBe("one-time-regrant");
    expect(exitCodeFor(result, { allowRegrant: true })).toBe(0);
  });

  it("does not satisfy a requirement for another team", async () => {
    const app = buildFixture("4.0.0", signingIdentity);
    const own = parseDesignatedRequirement(execFileSync("/usr/bin/codesign", ["-d", "-r-", app], { encoding: "utf8" }));
    const team = teamFromRequirement(own);
    expect(team).toMatch(/^[A-Z0-9]{10}$/);
    const otherTeam = team === "993D98NH4J" ? "ABCDE12345" : "993D98NH4J";
    expect(await satisfiesRequirement(app, own)).toBe(true);
    expect(await satisfiesRequirement(app, own.replace(`"${team}"`, `"${otherTeam}"`))).toBe(false);
  });
});
