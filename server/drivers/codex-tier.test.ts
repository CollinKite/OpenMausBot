import { describe, expect, it } from "vitest";

import { codexBaseModelOf, codexCyberOf, codexTierOf } from "./codex-tier.ts";

describe("codexCyberOf", () => {
  it("is null for a bare id", () => {
    expect(codexCyberOf("gpt-6-sol")).toBeNull();
  });

  it("reads the base model and program from a Daybreak Blue row", () => {
    expect(codexCyberOf("gpt-6-sol+daybreak-blue")).toEqual({ model: "gpt-6-sol", cyberAccessProgram: "daybreakBlue" });
    expect(codexCyberOf("gpt-5.6-terra+daybreak-blue")).toEqual({ model: "gpt-5.6-terra", cyberAccessProgram: "daybreakBlue" });
  });

  it("leaves a provider-qualified id alone", () => {
    expect(codexCyberOf("local::gpt-6-sol+daybreak-blue")).toBeNull();
  });

  it("is null for a service tier, another suffix, an empty base or a malformed id", () => {
    expect(codexCyberOf("gpt-6-sol+priority")).toBeNull();
    expect(codexCyberOf("gpt-6-sol+daybreak-red")).toBeNull();
    expect(codexCyberOf("gpt-6-sol+daybreak-blue+priority")).toBeNull();
    expect(codexCyberOf("+daybreak-blue")).toBeNull();
    expect(codexCyberOf("gpt-6-sol+priority+daybreak-blue")).toBeNull();
    expect(codexCyberOf("gpt-6-sol+daybreak-blue+daybreak-blue")).toBeNull();
    expect(codexCyberOf("gpt 6+daybreak-blue")).toBeNull();
    expect(codexCyberOf("")).toBeNull();
  });
});

describe("codexTierOf", () => {
  it("still reads a service tier, including an unknown suffix", () => {
    expect(codexTierOf("gpt-5.5+priority")).toEqual({ model: "gpt-5.5", tier: "priority" });
    expect(codexTierOf("gpt-5.5+daybreak-red")).toEqual({ model: "gpt-5.5", tier: "daybreak-red" });
  });

  it("never reads Daybreak Blue as a service tier", () => {
    expect(codexTierOf("gpt-6-sol+daybreak-blue")).toBeNull();
    expect(codexTierOf("gpt-6-sol+priority+daybreak-blue")).toBeNull();
  });

  it("is null for bare, qualified and malformed ids", () => {
    expect(codexTierOf("gpt-5.5")).toBeNull();
    expect(codexTierOf("local::foo+priority")).toBeNull();
    expect(codexTierOf("bad id+priority")).toBeNull();
  });
});

describe("codexBaseModelOf", () => {
  it("strips either variant and leaves plain and qualified ids", () => {
    expect(codexBaseModelOf("gpt-6-sol+daybreak-blue")).toBe("gpt-6-sol");
    expect(codexBaseModelOf("gpt-6-sol+priority")).toBe("gpt-6-sol");
    expect(codexBaseModelOf("gpt-6-sol")).toBe("gpt-6-sol");
    expect(codexBaseModelOf("local::gpt-6-sol+daybreak-blue")).toBe("local::gpt-6-sol+daybreak-blue");
    expect(codexBaseModelOf("gpt-6-sol+priority+daybreak-blue")).toBe("gpt-6-sol+priority+daybreak-blue");
  });
});
