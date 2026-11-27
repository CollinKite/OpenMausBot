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
