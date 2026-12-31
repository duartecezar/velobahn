// Decimal coordinates do not belong in a reported place or a counted station name.
// Precision does not make them safe: rounded coordinates still identify an area.
export const containsCoordinate = (value: string): boolean => /\d+[.,]\d+/.test(value);
