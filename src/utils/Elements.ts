export interface ElementInfo {
  symbol: string;
  name: string;
  number: number;
  initialUpgradeCost: BigNumber;
  upgradeCostGrowth: number;
  initialStockMultCost: BigNumber;
  stockMultCostGrowth: number;
  initialFusionMultCost: BigNumber;
  fusionMultCostGrowth: number;
}

import { BigNumber } from './BigNumber';

export const PERIODIC_TABLE: Record<number, ElementInfo> = {
  1: { 
    symbol: 'H', name: 'Hydrogen', number: 1, 
    initialUpgradeCost: { m: 5, e: 3 }, upgradeCostGrowth: 4,
    initialStockMultCost: { m: 1, e: 4 }, stockMultCostGrowth: 5,
    initialFusionMultCost: { m: 5, e: 4 }, fusionMultCostGrowth: 6
  },
  2: { 
    symbol: 'He', name: 'Helium', number: 2, 
    initialUpgradeCost: { m: 1, e: 4 }, upgradeCostGrowth: 4,
    initialStockMultCost: { m: 1, e: 6 }, stockMultCostGrowth: 5,
    initialFusionMultCost: { m: 5, e: 6 }, fusionMultCostGrowth: 6
  },
  3: { 
    symbol: 'Li', name: 'Lithium', number: 3, 
    initialUpgradeCost: { m: 2, e: 4 }, upgradeCostGrowth: 4,
    initialStockMultCost: { m: 1, e: 8 }, stockMultCostGrowth: 6,
    initialFusionMultCost: { m: 5, e: 8 }, fusionMultCostGrowth: 7
  },
  4: { 
    symbol: 'Be', name: 'Beryllium', number: 4, 
    initialUpgradeCost: { m: 5, e: 4 }, upgradeCostGrowth: 4,
    initialStockMultCost: { m: 1, e: 10 }, stockMultCostGrowth: 6,
    initialFusionMultCost: { m: 5, e: 10 }, fusionMultCostGrowth: 7
  },
  5: { 
    symbol: 'B', name: 'Boron', number: 5, 
    initialUpgradeCost: { m: 1, e: 5 }, upgradeCostGrowth: 4,
    initialStockMultCost: { m: 1, e: 12 }, stockMultCostGrowth: 7,
    initialFusionMultCost: { m: 5, e: 12 }, fusionMultCostGrowth: 8
  },
};

export function getElementByTier(tier: number): ElementInfo {
  return PERIODIC_TABLE[tier] || { 
    symbol: '??', 
    name: 'Unknown', 
    number: tier, 
    initialUpgradeCost: { m: 1, e: 2 }, upgradeCostGrowth: 4,
    initialStockMultCost: { m: 1, e: 4 }, stockMultCostGrowth: 5,
    initialFusionMultCost: { m: 5, e: 4 }, fusionMultCostGrowth: 6
  };
}
