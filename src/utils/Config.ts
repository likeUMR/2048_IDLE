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
  baseCost: BigNumber;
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

export interface AchievementConfig {
  id: string;
  name: string;
  description: string;
  isStarred: boolean;
  bonusText: string;
}

export interface TickerConfig {
  message: string;
}

const configStorage: Record<string, ModuleConfig> = {};
const shopConfigStorage: Record<string, ShopItemConfig> = {};
const achievementConfigStorage: Record<string, AchievementConfig> = {};
const tickerConfigStorage: TickerConfig[] = [];

export function resetConfigStorage(): void {
  Object.keys(configStorage).forEach(key => delete configStorage[key]);
  Object.keys(shopConfigStorage).forEach(key => delete shopConfigStorage[key]);
  Object.keys(achievementConfigStorage).forEach(key => delete achievementConfigStorage[key]);
  tickerConfigStorage.length = 0;
}

export async function loadGameConfig(basePath?: string): Promise<void> {
  resetConfigStorage();
  await Promise.all([
    loadBaseConfig(basePath),
    loadShopConfig(basePath),
    loadAchievementConfig(basePath),
    loadTickerConfig(basePath)
  ]);
}

async function loadBaseConfig(basePath?: string): Promise<void> {
  let csvText: string;
  
  if (typeof window !== 'undefined') {
    const response = await fetch('/game_config.csv');
    if (!response.ok) throw new Error('Failed to load game_config.csv');
    csvText = await response.text();
  } else {
    const fs = await import('fs');
    const path = await import('path');
    const targetPath = basePath ? path.join(basePath, 'game_config.csv') : path.join(process.cwd(), 'public', 'game_config.csv');
    csvText = fs.readFileSync(targetPath, 'utf-8');
  }

  const lines = csvText.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',');
    if (cols.length < 2) continue;
    const tier = cols[0] || '0';
    const type = cols[1];
    
    // Ensure we handle potential trailing commas or extra columns by focusing on first 6
    configStorage[`${tier}_${type}`] = {
      unlockCost: BigNumberUtils.fromNumber(parseFloat(cols[2]) || 0),
      baseCost: BigNumberUtils.fromNumber(parseFloat(cols[3]) || 0),
      costMult: parseFloat(cols[4]) || 1,
      effectBase: parseFloat(cols[5]) || 1
    };
  }
}

async function loadShopConfig(basePath?: string): Promise<void> {
  let csvText: string;
  if (typeof window !== 'undefined') {
    const response = await fetch('/shop_config.csv');
    if (!response.ok) throw new Error('Failed to load shop_config.csv');
    csvText = await response.text();
  } else {
    const fs = await import('fs');
    const path = await import('path');
    const targetPath = basePath ? path.join(basePath, 'shop_config.csv') : path.join(process.cwd(), 'public', 'shop_config.csv');
    csvText = fs.readFileSync(targetPath, 'utf-8');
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

async function loadAchievementConfig(basePath?: string): Promise<void> {
  let csvText: string;
  if (typeof window !== 'undefined') {
    const response = await fetch('/achievements_config.csv');
    if (!response.ok) throw new Error('Failed to load achievements_config.csv');
    csvText = await response.text();
  } else {
    const fs = await import('fs');
    const path = await import('path');
    const targetPath = basePath ? path.join(basePath, 'achievements_config.csv') : path.join(process.cwd(), 'public', 'achievements_config.csv');
    csvText = fs.readFileSync(targetPath, 'utf-8');
  }

  const lines = csvText.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    // Improved CSV parsing to handle commas within quoted fields
    const cols: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let char of line) {
      if (char === '"') inQuotes = !inQuotes;
      else if (char === ',' && !inQuotes) {
        cols.push(current);
        current = '';
      } else {
        current += char;
      }
    }
    cols.push(current);

    if (cols.length < 5) continue;
    const id = cols[0];
    achievementConfigStorage[id] = {
      id,
      name: cols[1],
      description: cols[2],
      isStarred: cols[3].toLowerCase() === 'true',
      bonusText: cols[4]
    };
  }
}

export function getShopConfig(): ShopItemConfig[] {
  return Object.values(shopConfigStorage);
}

export function getAchievementConfigs(): AchievementConfig[] {
  return Object.values(achievementConfigStorage);
}

export function getTickerConfigs(): TickerConfig[] {
  return [...tickerConfigStorage];
}

async function loadTickerConfig(basePath?: string): Promise<void> {
  let csvText: string;
  if (typeof window !== 'undefined') {
    const response = await fetch('/ticker_config.csv');
    if (!response.ok) throw new Error('Failed to load ticker_config.csv');
    csvText = await response.text();
  } else {
    const fs = await import('fs');
    const path = await import('path');
    const targetPath = basePath ? path.join(basePath, 'ticker_config.csv') : path.join(process.cwd(), 'public', 'ticker_config.csv');
    csvText = fs.readFileSync(targetPath, 'utf-8');
  }

  const lines = csvText.split('\n');
  tickerConfigStorage.length = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    // Basic CSV parse (handles quotes)
    const message = line.replace(/^"|"$/g, '').replace(/""/g, '"');
    tickerConfigStorage.push({ message });
  }
}

export function getModuleConfig(tier: number, type: string): ModuleConfig {
  // 尝试获取当前 Tier 的直接配置
  let cfg = configStorage[`${tier}_${type}`];
  
  // 如果连当前 Tier 也没有，尝试 Tier 0 (全局)
  if (!cfg) {
    cfg = configStorage[`0_${type}`];
  }

  if (!cfg) {
    console.warn(`Config missing for ${tier}_${type}`);
    return {
      unlockCost: { m: 0, e: 0 },
      baseCost: { m: 0, e: 0 },
      costMult: 1,
      effectBase: 1
    };
  }
  return cfg;
}
