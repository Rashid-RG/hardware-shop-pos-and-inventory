// Decimal arithmetic for invoice monetary totals. Convert the finite number's
// shortest decimal representation to a ratio before multiplying or rounding.
function decimalRatio(value: number): { numerator: bigint; denominator: bigint } {
  const [mantissa, exponent='0'] = String(value).toLowerCase().split('e');
  const negative = mantissa.startsWith('-');
  const [whole, fraction=''] = mantissa.replace(/^-/, '').split('.');
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction) * (negative ? -1n : 1n);
  return scale >= 0
    ? { numerator: digits, denominator: 10n ** BigInt(scale) }
    : { numerator: digits * 10n ** BigInt(-scale), denominator: 1n };
}

// Nearest cent, ties toward positive infinity (preserves Math.round's signed
// tie direction; positive currency values use ordinary decimal half-up).
function roundedRatio(numerator: bigint, denominator: bigint): bigint {
  const q = numerator / denominator;
  const r = numerator % denominator;
  if (r >= 0n) return r * 2n >= denominator ? q + 1n : q;
  return -r * 2n > denominator ? q - 1n : q;
}
function cents(value: number): bigint {
  if (!Number.isFinite(value)) return 0n;
  const { numerator, denominator } = decimalRatio(value);
  return roundedRatio(numerator * 100n, denominator);
}
const nonNegativeCents = (value: number) => cents(Number.isFinite(value) ? Math.max(0, value) : 0);
const money = (value: bigint) => Number(value) / 100;
export const roundMoney = (value: number) => money(cents(value));

/** Compute a percentage of a cent-normalized monetary amount without a binary
 * floating-point intermediate. Invalid/negative rates retain the old zero policy. */
function percentCents(amount: bigint, ratePercent: number): bigint {
  if (!Number.isFinite(ratePercent) || ratePercent <= 0) return 0n;
  const { numerator, denominator } = decimalRatio(ratePercent);
  return roundedRatio(amount * numerator, denominator * 100n);
}
export function moneyPercent(amount: number, ratePercent: number): number {
  return money(percentCents(nonNegativeCents(amount), ratePercent));
}
export function appliedInvoiceDiscount(lineSubtotal: number, discount: number): number {
  const subtotal = nonNegativeCents(lineSubtotal), requested = nonNegativeCents(discount);
  return money(requested > subtotal ? subtotal : requested);
}

// Preserve the register's existing tax policy: tax is calculated from the
// line-discounted subtotal; the invoice-wide discount reduces amount payable.
// Changing this tax policy requires separate business/accounting validation.
export function invoiceTotals(lineSubtotal: number, taxRatePercent: number, discount = 0) {
  const subtotal = nonNegativeCents(lineSubtotal), requested = nonNegativeCents(discount);
  const appliedDiscount = requested > subtotal ? subtotal : requested;
  const tax = percentCents(subtotal, taxRatePercent);
  return { subtotal: money(subtotal), tax: money(tax), total: money(subtotal - appliedDiscount + tax) };
}
