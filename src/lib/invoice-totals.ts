/** Shared invoice math used by the editor (live preview) and the server. */

export type InvoiceLineInput = { quantity: number; unit_price_cents: number };

export type InvoiceTotals = {
  subtotal_cents: number;
  discount_cents: number;
  tax_cents: number;
  surcharge_cents: number;
  total_cents: number;
};

/** Credit card surcharge: exactly this share of the pre-discount subtotal, with no flat fee added. */
export const CARD_SURCHARGE_BP = 300;

/** 3% of the subtotal by default, e.g. $200.00 → $6.00. Never more than 3%. */
export function calcCardSurcharge(subtotalCents: number, rateBp: number = CARD_SURCHARGE_BP) {
  if (subtotalCents <= 0) return 0;
  const bp = Math.min(Math.max(rateBp, 0), CARD_SURCHARGE_BP);
  return Math.round((subtotalCents * bp) / 10000);
}

/**
 * Totals: tax applies to the discounted subtotal; the card surcharge (when
 * enabled) is a plain percentage of the full subtotal.
 */
export function computeInvoiceTotals(
  lines: InvoiceLineInput[],
  discountCents: number,
  taxRateBp: number,
  cardSurcharge: boolean,
  surchargeBp: number = CARD_SURCHARGE_BP,
): InvoiceTotals {
  const subtotal = lines.reduce((sum, l) => sum + Math.round(l.quantity * l.unit_price_cents), 0);
  const discount = Math.min(Math.max(discountCents, 0), subtotal);
  const taxable = subtotal - discount;
  const tax = Math.round((taxable * taxRateBp) / 10000);
  const surcharge = cardSurcharge ? calcCardSurcharge(subtotal, surchargeBp) : 0;
  return {
    subtotal_cents: subtotal,
    discount_cents: discount,
    tax_cents: tax,
    surcharge_cents: surcharge,
    total_cents: taxable + tax + surcharge,
  };
}

/** A line's total for a given unit price: hourly lines bill hours × rate,
 *  every other line bills quantity × price. */
export function lineTotalForPrice(
  line: { quantity: number | null; hours: number | null },
  unitPriceCents: number,
) {
  return line.hours != null
    ? Math.round(Number(line.hours) * unitPriceCents)
    : Math.round((line.quantity ?? 1) * unitPriceCents);
}

/** Totals for lines whose amounts are already worked out (hourly lines bill hours × rate). */
export function totalsFromLineTotals(
  lineTotalsCents: number[],
  discountCents: number,
  taxRateBp: number,
  cardSurcharge: boolean,
  surchargeBp: number = CARD_SURCHARGE_BP,
): InvoiceTotals {
  const subtotal = lineTotalsCents.reduce((sum, c) => sum + c, 0);
  const discount = Math.min(Math.max(discountCents, 0), subtotal);
  const taxable = subtotal - discount;
  const tax = Math.round((taxable * taxRateBp) / 10000);
  const surcharge = cardSurcharge ? calcCardSurcharge(subtotal, surchargeBp) : 0;
  return { subtotal_cents: subtotal, discount_cents: discount, tax_cents: tax, surcharge_cents: surcharge, total_cents: taxable + tax + surcharge };
}
