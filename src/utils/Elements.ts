import { BigNumber } from './BigNumber';
import { getModuleConfig } from './Config';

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
  initialAutoOpCost: BigNumber;
  autoOpCostGrowth: number;
  initialAutoFusionCost: BigNumber;
  initialAutoBuyCost: BigNumber;
}

export function getElementByTier(tier: number): ElementInfo {
  const table: Record<number, { symbol: string; name: string }> = {
    1: { symbol: 'H', name: 'Hydrogen' },
    2: { symbol: 'He', name: 'Helium' },
    3: { symbol: 'Li', name: 'Lithium' },
    4: { symbol: 'Be', name: 'Beryllium' },
    5: { symbol: 'B', name: 'Boron' },
    6: { symbol: 'C', name: 'Carbon' },
    7: { symbol: 'N', name: 'Nitrogen' },
    8: { symbol: 'O', name: 'Oxygen' },
    9: { symbol: 'F', name: 'Fluorine' },
    10: { symbol: 'Ne', name: 'Neon' }
  };

  const base = table[tier];
  
  const unitCfg = getModuleConfig(tier, 'Unit');
  const stockMultCfg = getModuleConfig(tier, 'StockMult');
  const fusionMultCfg = getModuleConfig(tier, 'FusionMult');
  const autoOpCfg = getModuleConfig(tier, 'AutoOp');
  const autoFusionCfg = getModuleConfig(tier, 'AutoFusion');
  const autoBuyCfg = getModuleConfig(tier, 'AutoBuy');

  return {
    ...base,
    number: tier,
    initialUpgradeCost: unitCfg.baseCost,
    upgradeCostGrowth: unitCfg.costMult,
    initialStockMultCost: stockMultCfg.baseCost,
    stockMultCostGrowth: stockMultCfg.costMult,
    initialFusionMultCost: fusionMultCfg.baseCost,
    fusionMultCostGrowth: fusionMultCfg.costMult,
    initialAutoOpCost: autoOpCfg.baseCost,
    autoOpCostGrowth: autoOpCfg.costMult,
    initialAutoFusionCost: autoFusionCfg.unlockCost,
    initialAutoBuyCost: autoBuyCfg.unlockCost
  };
}

export const PERIODIC_TABLE: Record<number, ElementInfo> = {
  get 1() { return getElementByTier(1); },
  get 2() { return getElementByTier(2); },
  get 3() { return getElementByTier(3); },
  get 4() { return getElementByTier(4); },
  get 5() { return getElementByTier(5); },
  get 6() { return getElementByTier(6); },
  get 7() { return getElementByTier(7); },
  get 8() { return getElementByTier(8); },
  get 9() { return getElementByTier(9); },
  get 10() { return getElementByTier(10); }
} as any;
