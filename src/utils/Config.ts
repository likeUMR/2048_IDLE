import { BigNumber, BigNumberUtils } from './BigNumber';

export interface ModuleConfig {
  unlockCost: BigNumber;
  tierUnlockGrowth: number;
  baseCost: BigNumber;
  tierBaseGrowth: number;
  costMult: number;
  effectBase: number;
}

const configStorage: Record<string, ModuleConfig> = {};

export async function loadGameConfig(): Promise<void> {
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
  // Headers: Tier,Type,UnlockCost,TierUnlockGrowth,BaseCost,TierBaseGrowth,CostMult,EffectBase

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    
    const cols = line.split(',');
    if (cols.length < 2) continue;

    const tier = cols[0] || '0'; // 全局留空视为 Tier 0
    const type = cols[1];
    
    const config: ModuleConfig = {
      unlockCost: BigNumberUtils.fromNumber(parseFloat(cols[2]) || 0),
      tierUnlockGrowth: parseFloat(cols[3]) || 1,
      baseCost: BigNumberUtils.fromNumber(parseFloat(cols[4]) || 0),
      tierBaseGrowth: parseFloat(cols[5]) || 1,
      costMult: parseFloat(cols[6]) || 1,
      effectBase: parseFloat(cols[7]) || 1
    };
    
    configStorage[`${tier}_${type}`] = config;
  }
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
