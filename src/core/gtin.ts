// Preserve leading zeros. All four GS1 forms share the same mod-10 check digit.
export function gtin14(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^(?:\d{8}|\d{12,14})$/.test(value) || /^0+$/.test(value)) return;
  const digits = value.padStart(14, "0");
  const sum = [...digits].reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 1 : 3), 0);
  return sum % 10 === 0 ? digits : undefined;
}
