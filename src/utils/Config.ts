import { BigNumber, BigNumberUtils } from './BigNumber';

/**
 * 升级项显示顺序定义
 */
export const UPGRADE_TYPES = [
  'StockMult',
  'FusionMult',
  'Unit',
  'AutoOp',
  'AutoFusion'
] as const;

export interface ModuleConfig {
  unlockCost: BigNumber;
  tierUnlockGrowth: number;
  baseCost: BigNumber;
  tierBaseGrowth: number;
  costMult: number;
  effectBase: number;
}

export interface ShopItemConfig {
  id: string;
  name: string;
  description: string;
  baseCost: number;
  costMult: number;
  maxLevel: number;
  type: 'multiplier' | 'boolean';
  valuePerLevel: number;
}

const configStorage: Record<string, ModuleConfig> = {};
const shopConfigStorage: Record<string, ShopItemConfig> = {};

export async function loadGameConfig(): Promise<void> {
  await Promise.all([
    loadBaseConfig(),
    loadShopConfig()
  ]);
}

async function loadBaseConfig(): Promise<void> {
  let csvText: string;
  
  if (typeof window !== 'undefined') {
    const response = await fetch('/game_config.csv');
    if (!response.ok) throw new Error('Failed to load game_config.csv');
    csvText = await response.text();
  } else {
    const fs = await import('fs');
    const path = await import('path');
    csvText = fs.readFileSync(path.join(process.cwd(), 'public', 'game_config.csv'), 'utf-8');
  }

  const lines = csvText.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',');
    if (cols.length < 2) continue;
    const tier = cols[0] || '0';
    const type = cols[1];
    configStorage[`${tier}_${type}`] = {
      unlockCost: BigNumberUtils.fromNumber(parseFloat(cols[2]) || 0),
      tierUnlockGrowth: parseFloat(cols[3]) || 1,
      baseCost: BigNumberUtils.fromNumber(parseFloat(cols[4]) || 0),
      tierBaseGrowth: parseFloat(cols[5]) || 1,
      costMult: parseFloat(cols[6]) || 1,
      effectBase: parseFloat(cols[7]) || 1
    };
  }
}

async function loadShopConfig(): Promise<void> {
  let csvText: string;
  if (typeof window !== 'undefined') {
    const response = await fetch('/shop_config.csv');
    if (!response.ok) throw new Error('Failed to load shop_config.csv');
    csvText = await response.text();
  } else {
    const fs = await import('fs');
    const path = await import('path');
    csvText = fs.readFileSync(path.join(process.cwd(), 'public', 'shop_config.csv'), 'utf-8');
  }

  const lines = csvText.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',');
    if (cols.length < 8) continue;
    const id = cols[0];
    shopConfigStorage[id] = {
      id,
      name: cols[1],
      description: cols[2],
      baseCost: parseFloat(cols[3]),
      costMult: parseFloat(cols[4]),
      maxLevel: parseInt(cols[5]),
      type: cols[6] as any,
      valuePerLevel: parseFloat(cols[7])
    };
  }
}

export function getShopConfig(): ShopItemConfig[] {
  return Object.values(shopConfigStorage);
}

export function getModuleConfig(tier: number, type: string): ModuleConfig {
  // 尝试获取当前 Tier 的直接配置
  let cfg = configStorage[`${tier}_${type}`];
  
  // 如果没有当前 Tier 的，尝试获取 Tier 1 作为基准
  if (!cfg) {
    cfg = configStorage[`1_${type}`];
    if (cfg && tier > 1) {
      // 根据 Tier 增长系数动态计算
      return {
        ...cfg,
        unlockCost: BigNumberUtils.multiply(cfg.unlockCost, Math.pow(cfg.tierUnlockGrowth, tier - 1)),
        baseCost: BigNumberUtils.multiply(cfg.baseCost, Math.pow(cfg.tierBaseGrowth, tier - 1)),
      };
    }
  }

  // 如果连 Tier 1 也没有，尝试 Tier 0 (全局)
  if (!cfg) {
    cfg = configStorage[`0_${type}`];
  }

  if (!cfg) {
    console.warn(`Config missing for ${tier}_${type}`);
    return {
      unlockCost: { m: 0, e: 0 },
      tierUnlockGrowth: 1,
      baseCost: { m: 0, e: 0 },
      tierBaseGrowth: 1,
      costMult: 1,
      effectBase: 1
    };
  }
  return cfg;
}
