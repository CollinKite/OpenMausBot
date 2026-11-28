import { describe, expect, it } from "vitest";
import { LOCAL_ONLY } from "../../../shared/local-only";
import { fullContext, resolveSettingsTarget, searchSettings, visiblePages } from "./settings-index";

describe("local-only Settings", () => {
  it("has no Plan & billing page, even where a plan could be read", () => {
    expect(LOCAL_ONLY).toBe(true);
    expect(visiblePages(fullContext({ plan: true })).map((page) => page.id)).not.toContain("plan");
    expect(resolveSettingsTarget("cloudAccount", fullContext({ plan: true }))).toEqual({ page: "account" });
  });

  it("does not find billing or upgrade in search", () => {
    for (const query of ["billing", "invoice", "subscription", "upgrade"]) {
      const hits = searchSettings(query, fullContext(), (entry) => entry.labelKey, (page) => page.labelKey);
      expect(hits.some((hit) => hit.entry.page === "plan")).toBe(false);
    }
  });
});

describe("local-only Settings: no usage analytics", () => {
  const ANALYTICS_WORDS = ["analytics", "usage analytics", "telemetry", "privacy"];

  it("does not find the Usage analytics switch in search, on a desktop or in a browser, Simple or Advanced", () => {
    for (const ctx of [fullContext(), fullContext({ advanced: false }), fullContext({ desktop: false })]) {
      for (const query of ANALYTICS_WORDS) {
        const hits = searchSettings(query, ctx, (entry) => entry.labelKey, (page) => page.labelKey);
        expect(hits.some((hit) => hit.entry.id === "analytics" || hit.entry.anchor === "privacy"), `${query}`).toBe(false);
        expect(hits.some((hit) => hit.entry.id === "page:general"), `${query} lands on General`).toBe(false);
      }
    }
  });

  it("still finds General's other rows", () => {
    const hits = searchSettings("notifications", fullContext(), (entry) => entry.labelKey, (page) => page.labelKey);
    expect(hits.some((hit) => hit.entry.page === "general" || hit.entry.page === "app")).toBe(true);
  });
});
