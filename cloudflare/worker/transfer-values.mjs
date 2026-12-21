// Preserve the chosen labels and order. An empty legacy field must not hide
// a value printed on the same transfer. Never add keys to the public selection.
export function hasValue(value) {
  return ["string", "number", "boolean"].includes(typeof value) &&
    !!String(value).replace(/[\s\u200e\u200f\u2066-\u2069]/g, "");
}

export function savedField(data, key) {
  return [data?.bookValues?.[key], data?.[key]].find(hasValue);
}

export function mergeFields(...groups) {
  const fields = new Map();
  for (const items of groups)
    for (const field of items) {
      if (!field?.key) continue;
      const old = fields.get(field.key);
      if (!old) fields.set(field.key, field);
      else if (!hasValue(old.value) && hasValue(field.value))
        fields.set(field.key, { ...old, value: field.value });
    }
  return [...fields.values()];
}
