import { describe, expect, it } from "vitest";
import { LOCAL_ONLY } from "../../../shared/local-only";
import { en } from "@/locales";
import { SETTINGS_PLACES } from "../../../shared/settings-places";
import { fullContext, resolveSettingsTarget, searchSettings, SETTINGS_INDEX, visiblePages } from "./settings-index";
import { buildSettingsPlaces, offered } from "./settings-places";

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

describe("local-only Settings: the places bots cite", () => {
  const places = () => buildSettingsPlaces(en);
  const hidden = ["page:plan", "plan", "together", "this-week", "analytics", "page:privacy", "off-the-grid", "daily-checkin"];

  it("leaves out Plan & billing, Usage analytics and the Privacy page, in the built list and the written-out file", () => {
    for (const list of [places(), SETTINGS_PLACES]) {
      const ids = list.map((place) => place.id);
      for (const id of hidden) expect(ids, id).not.toContain(id);
      expect(list.some((place) => /Plan & billing|→ Privacy/.test(place.path))).toBe(false);
    }
  });

  it("names no analytics or billing word anywhere a bot could cite", () => {
    for (const place of places()) {
      for (const word of ["analytics", "usage analytics", "telemetry", "billing", "invoice", "upgrade"]) {
        expect(place.words, `${place.id} ${word}`).not.toContain(word);
      }
    }
  });

  it("keeps every row some place shows, General's other rows included", () => {
    const ids = places().map((place) => place.id);
    for (const id of ["page:general", "notifications", "language", "fallback-chain", "keys"]) expect(ids, id).toContain(id);
    // Usage data, upstream's Promotional messages switch, and the Privacy page's Off the grid and Daily check-in (the fork
    // is always Off the grid).
    const hidden = new Set(["analytics", "promotions", "off-the-grid", "daily-checkin"]);
    const kept = SETTINGS_INDEX.filter((entry) => entry.page !== "plan" && !hidden.has(entry.id)).length;
    expect(ids.filter((id) => SETTINGS_INDEX.some((entry) => entry.id === id))).toHaveLength(kept);
  });

  it("offers a row only when some kind of place shows it", () => {
    expect(offered(() => false)).toBe(false);
    expect(offered(() => true)).toBe(true);
    expect(offered((ctx) => ctx.team === true)).toBe(true);
    expect(offered((ctx) => ctx.cloud === true && ctx.storage === true)).toBe(true);
  });
});
