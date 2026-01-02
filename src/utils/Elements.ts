export interface ElementInfo {
  symbol: string;
  name: string;
  number: number;
}

export const PERIODIC_TABLE: Record<number, ElementInfo> = {
  1: { symbol: 'H', name: 'Hydrogen', number: 1 },
  2: { symbol: 'He', name: 'Helium', number: 2 },
  3: { symbol: 'Li', name: 'Lithium', number: 3 },
  4: { symbol: 'Be', name: 'Beryllium', number: 4 },
  5: { symbol: 'B', name: 'Boron', number: 5 },
  6: { symbol: 'C', name: 'Carbon', number: 6 },
  7: { symbol: 'N', name: 'Nitrogen', number: 7 },
  8: { symbol: 'O', name: 'Oxygen', number: 8 },
  9: { symbol: 'F', name: 'Fluorine', number: 9 },
  10: { symbol: 'Ne', name: 'Neon', number: 10 },
  // ... can be expanded
};

export function getElementByTier(tier: number): ElementInfo {
  return PERIODIC_TABLE[tier] || { symbol: '??', name: 'Unknown', number: tier };
}
