// Decimal arithmetic for invoice monetary totals. Convert the finite number's
// shortest decimal representation to a ratio before multiplying or rounding.
export function decimalRatio(value: number): { numerator: bigint; denominator: bigint } {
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
export function roundedRatio(numerator: bigint, denominator: bigint): bigint {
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

// Round only after multiplying the original decimal unit cost by a whole
// quantity. This is also used for Box/Piece cost snapshots.
export function moneyTimesQuantity(unit: number, quantity: number): number {
  if (!Number.isFinite(unit) || !Number.isSafeInteger(quantity) || quantity < 0) return 0;
  const { numerator, denominator } = decimalRatio(unit);
  return money(roundedRatio(numerator * BigInt(quantity) * 100n, denominator));
}
export function sumMoney(amounts: readonly number[]): number {
  return money(amounts.reduce((sum, amount) => sum + cents(amount), 0n));
}
export const MAX_STORED_MONEY = 9_999_999_999.99;
export function validStoredMoney(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= MAX_STORED_MONEY && roundMoney(value) === value;
}

/** New line pricing uses the precision of the stored fields: two decimal
 * unit price, two decimal percentage, two decimal fixed discount. Calculate
 * the remaining percentage directly (not rounded discount subtraction),
 * then cap the fixed discount at that rounded net. Every component reconciles. */
export function invoiceLinePricing(unitPrice: number, quantity: number, discountPercent = 0, fixedDiscount = 0) {
  const gross = nonNegativeCents(unitPrice) * BigInt(Number.isSafeInteger(quantity) && quantity > 0 ? quantity : 0);
  const percentDiscount = roundMoney(Number.isFinite(discountPercent) ? Math.min(100, Math.max(0, discountPercent)) : 0);
  const basis = cents(percentDiscount);
  const adjusted = roundedRatio(gross * (10000n - basis), 10000n);
  const fixed = nonNegativeCents(fixedDiscount);
  const rupeeDiscount = fixed > adjusted ? adjusted : fixed;
  const lineTotal = adjusted - rupeeDiscount;
  return {gross:money(gross), percentDiscount, rupeeDiscount:money(rupeeDiscount), lineTotal:money(lineTotal), lineDiscountTotal:money(gross-lineTotal)};
}

// Only explicitly marked new invoices use new arithmetic in saved-document
// renderers; historical reprints retain their original calculation path.
export function savedInvoiceLinePricing(item: {sellingPrice:number;quantity:number;discount:number;discountAmount?:number}, version?: number) {
  if (version === 1) return invoiceLinePricing(item.sellingPrice,item.quantity,item.discount,item.discountAmount);
  const gross = Number(item.sellingPrice || 0) * Number(item.quantity || 0);
  const percentDiscount = Number(item.discount || 0);
  const adjusted = gross * (1 - percentDiscount / 100);
  const rupeeDiscount = Math.min(adjusted, Number(item.discountAmount || 0));
  const lineTotal = Math.max(0, adjusted - rupeeDiscount);
  return {gross,percentDiscount,rupeeDiscount,lineTotal,lineDiscountTotal:gross-lineTotal};
}
