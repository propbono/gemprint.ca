export function roundMarkup(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function markupFromPrice(
  basePrice: number,
  price: number
): number | null {
  if (!Number.isFinite(basePrice) || basePrice <= 0) return null;
  if (!Number.isFinite(price) || price < 0) return null;
  return roundMarkup(price / basePrice);
}

export function priceFromMarkup(
  basePrice: number,
  markup: number
): number | null {
  if (!Number.isFinite(basePrice) || basePrice <= 0) return null;
  if (!Number.isFinite(markup) || markup <= 0) return null;
  return Math.round(basePrice * markup);
}
