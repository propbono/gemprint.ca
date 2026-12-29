/** Parses the legacy `?config=<JSON>` product configurator seed. */
export type ConfigSeed = {
  options?: Record<string, number>;
  quantity?: number | null;
};

export function parseConfigSeed(raw: string | null | undefined): ConfigSeed {
  const value = raw?.trim();
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    if (typeof parsed !== "object" || parsed == null) return {};
    const record = parsed as Record<string, unknown>;
    const options: Record<string, number> = {};
    const optionsRaw = record.options;
    if (typeof optionsRaw === "object" && optionsRaw != null) {
      for (const [key, optionValue] of Object.entries(
        optionsRaw as Record<string, unknown>
      )) {
        if (typeof optionValue === "number" && Number.isFinite(optionValue)) {
          options[key] = optionValue;
        }
      }
    }
    const quantity =
      typeof record.quantity === "number" && Number.isFinite(record.quantity)
        ? record.quantity
        : null;
    return { options, quantity };
  } catch {
    return {};
  }
}
