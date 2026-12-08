// Fork: the Fallback models feature's words in every language pack. Each pack names the Settings section and the
// server's "<model> failed — answered with <model>" notice; Brazilian Portuguese, the one complete pack, has every key.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = "src/locales";
const read = (file: string): Record<string, string> => JSON.parse(readFileSync(join(DIR, file), "utf8"));
const en = read("en.json");
const PACKS = readdirSync(DIR).filter((file) => file.endsWith(".json") && file !== "en.json" && file !== "source-hashes.json");
const FALLBACK_KEYS = Object.keys(en).filter((key) => key.startsWith("settings.fallback."));
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("Fallback models words", () => {
  it("English has the Settings words and the notice", () => {
    expect(FALLBACK_KEYS.length).toBeGreaterThanOrEqual(13);
    expect(en["server.fallback.answered"]).toBe("{from} failed — answered with {to}");
  });

  it("reads every language pack there is", () => {
    expect(PACKS.length).toBeGreaterThanOrEqual(18);
  });

  it.each(PACKS)("%s names the section and the notice in its own words", (file) => {
    const pack = read(file);
    for (const key of ["settings.fallback.title", "server.fallback.answered"]) {
      expect(pack[key], `${file} ${key}`).toBeTruthy();
      expect(pack[key], `${file} ${key} is still English`).not.toBe(en[key]);
    }
    expect(placeholders(pack["server.fallback.answered"]!)).toEqual(["from", "to"]);
  });

  it.each(PACKS)("%s keeps each Fallback models placeholder it translates", (file) => {
    const pack = read(file);
    for (const key of FALLBACK_KEYS.filter((one) => Object.hasOwn(pack, one))) {
      expect(placeholders(pack[key]!), `${file} ${key}`).toEqual(placeholders(en[key]!));
    }
  });

  it("Brazilian Portuguese has every Fallback models key", () => {
    const pack = read("pt-br.json");
    expect(FALLBACK_KEYS.filter((key) => !Object.hasOwn(pack, key))).toEqual([]);
  });
});
