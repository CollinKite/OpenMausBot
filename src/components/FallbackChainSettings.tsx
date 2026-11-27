import { useRef, useState } from "react";
import { api, type ConfigStatus } from "@/state/store";
import { t } from "@/lib/i18n";
import { SettingRow, SettingsRows, Switch } from "./SettingsPrimitives";
import { Select } from "./Select";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";

type Chain = NonNullable<ConfigStatus["fallbackChain"]>;
type Entry = Chain["chain"][number];

const MAX_CHAIN = 5;
const complete = (entry: Entry) => Boolean(entry.instanceId && entry.model);

/** Fallback models: when a turn fails, that one message is retried on the next model in this ordered list. Off by default.
 * It saves as you go; a row with no model yet stays a draft and nothing saves until every row is complete. */
export function FallbackChainSettings() {
  const state = useStoreSelector((s) => ({ config: s.config, instances: s.instances }), sameFields), dispatch = useStoreDispatch();
  const [draft, setDraft] = useState<Chain | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const value: Chain = draft ?? state.config?.fallbackChain ?? { enabled: false, chain: [] };
  const engines = state.instances.filter((instance) => instance.snapshot.state === "available" && !instance.policy);
  const modelsOf = (instanceId: string) => {
    const found = engines.find((instance) => instance.instanceId === instanceId);
    return found?.models.options.filter((model) => !model.orgBlocked && !model.needsCliUpdate && (found.snapshot.authenticated !== false || model.custom)) ?? [];
  };
  const save = async (next: Chain) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const config = await api<ConfigStatus>("/api/config", {
        method: "PUT",
        body: JSON.stringify({ fallbackChain: { enabled: next.enabled, chain: next.chain.filter(complete) } }),
      });
      dispatch({ type: "configStatus", config });
      setDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("settings.fallback.error"));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };
  const change = (next: Chain) => {
    setDraft(next);
    setError("");
    if (next.chain.every(complete)) void save(next);
  };
  const setEntry = (index: number, entry: Entry) => change({ ...value, chain: value.chain.map((old, at) => (at === index ? entry : old)) });
  const move = (index: number, by: -1 | 1) => {
    const chain = [...value.chain];
    [chain[index], chain[index + by]] = [chain[index + by]!, chain[index]!];
    change({ ...value, chain });
  };
  const hasDraftRow = value.chain.some((entry) => !complete(entry));
  const status = error ? <span role="alert" className="text-danger">{error}</span>
    : saving ? <span role="status">{t("settings.threads.saving")}</span>
    : hasDraftRow ? t("settings.fallback.incomplete")
    : value.enabled && !value.chain.length ? t("settings.fallback.empty") : undefined;
  return (
    <SettingsRows selectWidth={200}>
      <SettingRow title={t("settings.fallback.enable")} subtitle={<span id="fallback-chain-help">{t("settings.fallback.short")}</span>} message={status}>
        <Switch id="fallback-chain-enabled" checked={value.enabled} disabled={saving || !state.config} aria-label={t("settings.fallback.enable")}
          aria-describedby="fallback-chain-help" onClick={() => change({ ...value, enabled: !value.enabled })} />
      </SettingRow>
      {value.chain.map((entry, index) => {
        const n = String(index + 1);
        const engine = engines.find((instance) => instance.instanceId === entry.instanceId);
        const models = modelsOf(entry.instanceId);
        const ready = models.some((model) => model.id === entry.model);
        return (
          <SettingRow key={index} title={`${n}.`}>
            <div className="flex flex-wrap items-center gap-2" data-fallback-row={n}>
              <Select aria-label={t("settings.fallback.engine", { n })} value={entry.instanceId} disabled={saving}
                onChange={(event) => setEntry(index, { instanceId: event.target.value, model: "" })}>
                <option value="">{t("settings.recovery.chooseEngine")}</option>
                {entry.instanceId && !engine && <option value={entry.instanceId} disabled>{t("settings.recovery.unavailable", { name: entry.instanceId })}</option>}
                {engines.map((instance) => <option key={instance.instanceId} value={instance.instanceId}
                  disabled={!instance.models.options.some((model) => instance.snapshot.authenticated !== false || model.custom)}>{instance.displayName}</option>)}
              </Select>
              <Select aria-label={t("settings.fallback.model", { n })} value={entry.model} disabled={saving || !engine}
                onChange={(event) => setEntry(index, { instanceId: entry.instanceId, model: event.target.value })}>
                <option value="">{t("settings.recovery.chooseModel")}</option>
                {entry.model && !ready && <option value={entry.model} disabled>{t("settings.recovery.unavailable", { name: entry.model })}</option>}
                {models.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
              </Select>
              <button type="button" disabled={saving || index === 0} aria-label={t("settings.fallback.up", { n })} onClick={() => move(index, -1)}>↑</button>
              <button type="button" disabled={saving || index === value.chain.length - 1} aria-label={t("settings.fallback.down", { n })} onClick={() => move(index, 1)}>↓</button>
              <button type="button" disabled={saving} aria-label={t("settings.fallback.remove", { n })}
                onClick={() => change({ ...value, chain: value.chain.filter((_, at) => at !== index) })}>✕</button>
            </div>
          </SettingRow>
        );
      })}
      <SettingRow title={t("settings.fallback.add")} message={value.chain.length >= MAX_CHAIN ? t("settings.fallback.full", { max: String(MAX_CHAIN) }) : undefined}>
        <button type="button" disabled={saving || value.chain.length >= MAX_CHAIN} aria-label={t("settings.fallback.add")}
          onClick={() => { setDraft({ ...value, chain: [...value.chain, { instanceId: "", model: "" }] }); setError(""); }}>+</button>
      </SettingRow>
    </SettingsRows>
  );
}
