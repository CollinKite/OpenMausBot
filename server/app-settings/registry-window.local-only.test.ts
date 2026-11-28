// Fork test: uses the real LOCAL_ONLY flag (true in this fork).
import { describe, expect, it } from "vitest";

import { LOCAL_ONLY } from "../../shared/local-only.ts";
import { SETTINGS_PLACES } from "../../shared/settings-places.ts";
import { findPlaces, placesList } from "./places.ts";
import type { SettingEntry, WindowPref } from "./registry.ts";
import { windowEntries } from "./registry-window.ts";

/** Records each window preference's id and place, and hands back a stand-in entry. */
function recorded() {
  const seen: Array<{ id: string; where: string; words: string[] }> = [];
  const windowPref: WindowPref = (id, _label, _help, where, synonyms) => {
    seen.push({ id, where, words: synonyms });
    return { id } as unknown as SettingEntry;
  };
  const entries = windowEntries(windowPref, () => undefined);
  return { seen, entries };
}

describe("local-only app settings: no usage analytics", () => {
  it("offers bots neither Usage analytics nor Product update emails", () => {
    expect(LOCAL_ONLY).toBe(true);
    const { seen, entries } = recorded();
    expect(seen.map((entry) => entry.id)).not.toContain("general.analytics");
    expect(seen.map((entry) => entry.id)).not.toContain("account.productEmails");
    expect(entries).toHaveLength(seen.length);
    expect(seen.some((entry) => entry.where === "analytics")).toBe(false);
    expect(seen.some((entry) => entry.words.includes("telemetry") || entry.words.includes("tracking"))).toBe(false);
  });

  it("keeps the other window preferences, each at a place Settings has", () => {
    const { seen } = recorded();
    for (const id of ["general.finishedNotifications", "general.notificationFeed", "general.openAtLogin", "general.followUp"]) {
      expect(seen.map((entry) => entry.id), id).toContain(id);
    }
    const places = new Set<string>(SETTINGS_PLACES.map((place) => place.id));
    for (const entry of seen) expect(places.has(entry.where), `${entry.id} → ${entry.where}`).toBe(true);
  });

  it("names no Privacy row when a bot looks for analytics", () => {
    for (const words of ["analytics", "usage analytics", "telemetry"]) {
      expect(findPlaces(words).some((path) => /Privacy|analytics/i.test(path)), words).toBe(false);
    }
    expect(placesList()).not.toMatch(/→ Privacy|Plan & billing/);
  });
});
