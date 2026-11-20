const skuNumberFields = {
  unitPrice: { min: 0, decimal: true, error: "Price must be zero or more, with up to two decimal places." },
  gstRate: { min: 0, max: 100, decimal: true, error: "GST rate must be between 0 and 100, with up to two decimal places." },
  displayOrder: { error: "Display order must be a whole number." },
  leadTimeDays: { min: 0, error: "Product lead time must be a whole number of days, zero or more." },
};

const normalizeNumber = (rawValue, { min = -Infinity, max = Infinity, decimal, error }) => {
  if (rawValue === null) return 0;
  if (typeof rawValue !== "number" && typeof rawValue !== "string") throw new RangeError(error);

  const input = String(rawValue).trim();
  if (!input) return 0;

  const number = Number(input);
  const validNumber = decimal
    ? /^-?(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(input) && Number.isFinite(number)
    : /^-?\d+$/.test(input) && Number.isSafeInteger(number);
  if (!validNumber || number < min || number > max) throw new RangeError(error);
  return number;
};

export const normalizeSkuEditorNumbers = (fields) => {
  const normalized = {};
  for (const [field, rules] of Object.entries(skuNumberFields)) {
    if (Object.hasOwn(fields, field)) normalized[field] = normalizeNumber(fields[field], rules);
  }
  return normalized;
};
