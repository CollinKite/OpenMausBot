// Local-only fork: upstream's "Promotional messages" switch (Settings → Features) turns on Cloud and Team offers and
// sponsored cards such as the ModelGo card. The fork has none, so promotions are always off and the switch is not shown.
// Uses the real LOCAL_ONLY flag (no mock).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only";
import { SETTINGS_PLACES } from "../../shared/settings-places";
import { fullContext, SETTINGS_INDEX, searchSettings } from "@/components/settings/settings-index";
import { promotionsEnabled } from "@/lib/feature-flags";
import { setLocale, t } from "@/lib/i18n";

const store = vi.hoisted(() => ({ config: { features: { skillBurger: true, threadTabs: true, suggestedReplies: true, skillsLibrary: true, promotions: true } } }));
vi.mock("@/state/store-select", () => ({ useStoreSelector: (pick: (state: unknown) => unknown) => pick(store), useStoreDispatch: () => vi.fn() }));
vi.mock("@/state/store", () => ({ api: vi.fn() }));
vi.mock("@/components/settings/settings-shell", () => ({ useSettingsShell: () => ({ ctx: fullContext({ advanced: true }) }) }));

import { FeaturesPage } from "@/components/settings/pages/FeaturesPage";

describe("local-only: no promotions", () => {
  it("ships with the local-only flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  it("promotions are off whatever the place's switch says", () => {
    for (const config of [null, undefined, {}, { features: {} }, { features: { promotions: true } }, { features: { promotions: false } }]) {
      expect(promotionsEnabled(config), JSON.stringify(config)).toBe(false);
    }
  });

  it("the Features page shows its other switches but no Promotional messages switch", () => {
    setLocale("en");
    const html = renderToStaticMarkup(createElement(FeaturesPage));
    expect(html).toContain('data-feature-switch="skillBurger"');
    expect(html).toContain('data-feature-switch="skillsLibrary"');
    expect(html).not.toContain('data-feature-switch="promotions"');
    expect(html).not.toContain(t("settings.features.promotions"));
    expect(html).not.toContain(t("settings.features.promotionsLine"));
  });

  it("Settings search never offers the switch", () => {
    const ctx = fullContext({ advanced: true });
    const entry = SETTINGS_INDEX.find((row) => row.id === "promotions");
    expect(entry?.when?.(ctx)).toBe(false);
    for (const words of ["promotional", "promotions", "ads", "offers", "sponsor", "upgrade messages"]) {
      const hits = searchSettings(words, ctx, (row) => t(row.labelKey), (page) => t(page.labelKey));
      expect(hits.map((hit) => hit.entry.id), words).not.toContain("promotions");
    }
  });

  it("bots are told of no Promotional messages place", () => {
    expect(SETTINGS_PLACES.map((place) => place.id)).not.toContain("promotions");
    expect(SETTINGS_PLACES.some((place) => /Promotional messages/.test(place.path))).toBe(false);
  });

  it("the app's notices force the sponsor card off too, not only through the promotions switch", () => {
    const source = readFileSync(join(process.cwd(), "src", "components", "AppNotices.tsx"), "utf8");
    const forced = source.match(/const localOnly = [^;]*? LOCAL_ONLY \? \{ \.\.\.map,([^}]*)\} : map;/s);
    expect(forced, "the local-only notice map is in AppNotices.tsx").toBeTruthy();
    expect(forced![1]).toContain("[MODELGO_CARD_NOTICE]: false");
    expect(forced![1], "the AdPlug partner popup (upstream 0.1.207)").toContain("[ADPLUG_CARD_NOTICE]: false");
    expect(forced![1], "the Hindsight partner popup (upstream 0.1.213)").toContain("[HINDSIGHT_CARD_NOTICE]: false");
    expect(source).toMatch(/nextNotice\(localOnly\(\{/);
  });

  it("the Cloud popup, the bigger-plan popup and the in-chat upgrade card are forced off, not only through the promotions switch", () => {
    const notices = readFileSync(join(process.cwd(), "src", "components", "AppNotices.tsx"), "utf8");
    expect(notices, "nothing asks for the prompts' switch").toMatch(/usePromptSwitches\(!LOCAL_ONLY && /);
    expect(notices).toMatch(/const popupOn = !LOCAL_ONLY && /);
    expect(notices).toMatch(/const cloudOfferHere = LOCAL_ONLY \? false : /);
    const chat = readFileSync(join(process.cwd(), "src", "components", "ChatView.tsx"), "utf8");
    const mounts = chat.match(/<UpgradeCardSlot\b/g) ?? [];
    expect(mounts, "the chat mounts the card once").toHaveLength(1);
    expect(chat).toMatch(/\{!LOCAL_ONLY && <UpgradeCardSlot\b/);
  });
});
