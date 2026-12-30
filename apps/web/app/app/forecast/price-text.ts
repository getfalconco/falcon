/** A price of a forecast as it is written: whole dollars for a stock that costs $50 or more, cents below. In these numbers its table adds up. */
export const priceText = (price: number, close: number): string => `$${price.toLocaleString("en-US", close >= 50 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
