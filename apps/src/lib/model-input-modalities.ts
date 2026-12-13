type Capabilities = Record<string, unknown>;

function nestedCapabilities(record: Capabilities): Capabilities | undefined {
  const value = record.capabilities;
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Capabilities
    : undefined;
}

// Match the V2 discovery sanitizer: the first present alias wins, even if invalid.
export function manualInputModalities(record: Capabilities): string[] | undefined {
  for (const source of [record, nestedCapabilities(record)]) {
    if (!source) continue;
    for (const key of ["input_modalities", "inputModalities"]) {
      if (!Object.hasOwn(source, key)) continue;
      const raw = source[key];
      if (!Array.isArray(raw)) return undefined;
      const inputs = raw.slice(0, 100)
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => item === "text" || item === "image" || item === "audio");
      return inputs.length || !raw.length ? inputs : undefined;
    }
  }
}

function withoutInputs(record: Capabilities): Capabilities {
  const next = { ...record };
  delete next.input_modalities;
  delete next.inputModalities;
  return next;
}

export function withImageInput(
  record: Capabilities, mode: "on" | "off" | "auto", effective: string[],
): Capabilities {
  const next = withoutInputs(record);
  const nested = nestedCapabilities(record);
  if (nested) next.capabilities = withoutInputs(nested);
  if (mode !== "auto") {
    const other = effective.filter((item) => item !== "image");
    next.input_modalities = mode === "on" ? [...other, "image"] : other;
  }
  return next;
}
