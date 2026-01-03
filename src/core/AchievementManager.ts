import { BigNumber, BigNumberUtils } from '../utils/BigNumber';
import { getAchievementConfigs, getModuleConfig } from '../utils/Config';

export interface Achievement {
  id: string;
  name: string;
  description: string;
  unlocked: boolean;
  isStarred: boolean;
  bonusText?: string;
}

export interface Modifiers {
  stockMultBaseAdd: number;
  stockMultTotalMult: number;
  fusionMultBaseAdd: number;
  fusionMultTotalMult: number;
  unitBaseAdd: number;
  unitTotalMult: number;
  energyTotalMult: number;
  tierStockMults: Record<number, number>; // Tier specific stock multipliers
  tierFusionMults: Record<number, number>; // Tier specific fusion multipliers
  globalProductionMult: number; // Global production multiplier
  shopStockMult: number;
  shopFusionMult: number;
  shopEnergyMult: number;
}

export class AchievementManager {
  private static instance: AchievementManager;
  private achievements: Achievement[] = [];
  private modifiers: Modifiers = {
    stockMultBaseAdd: 0,
    stockMultTotalMult: 1,
    fusionMultBaseAdd: 0,
    fusionMultTotalMult: 1,
    unitBaseAdd: 0,
    unitTotalMult: 1,
    energyTotalMult: 1,
    tierStockMults: {},
    tierFusionMults: {},
    globalProductionMult: 1,
    shopStockMult: 1,
    shopFusionMult: 1,
    shopEnergyMult: 1,
  };
  private onUnlockCallbacks: ((achievement: Achievement) => void)[] = [];

  private constructor() {
    this.initAchievements();
  }

  public static getInstance(): AchievementManager {
    if (!AchievementManager.instance) {
      AchievementManager.instance = new AchievementManager();
    }
    return AchievementManager.instance;
  }

  public static resetInstance(): void {
    AchievementManager.instance = new AchievementManager();
  }

  private initAchievements() {
    const configs = getAchievementConfigs();
    this.achievements = configs.map(c => ({
      ...c,
      unlocked: false
    }));
  }

  public getAchievements(): Achievement[] {
    return this.achievements;
  }

  public getModifiers(): Modifiers {
    const achievementEnergyMult = this.getAchievementEnergyMult();
    
    // 返回最终计算后的修正量对象，但不修改内部存储的原始值
    return {
      ...this.modifiers,
      // 最终能量倍率 = 基础(通常为1) * 成就加成 * 商店加成
      energyTotalMult: this.modifiers.energyTotalMult * achievementEnergyMult * this.modifiers.shopEnergyMult
    };
  }

  public getAchievementEnergyMult(): number {
    const unlockedCount = this.achievements.filter(a => a.unlocked).length;
    const bonusCfg = getModuleConfig(0, 'AchievementBonus');
    const bonusPerAch = bonusCfg.baseCost.m || 1.05;
    return Math.pow(bonusPerAch, unlockedCount);
  }

  public getRawModifiers(): Modifiers {
    return { ...this.modifiers };
  }

  public unlock(id: string): void {
    const achievement = this.achievements.find(a => a.id === id);
    if (achievement && !achievement.unlocked) {
      achievement.unlocked = true;
      this.onUnlockCallbacks.forEach(cb => cb(achievement));
    }
  }

  public onUnlock(achievement: Achievement): void;
  public onUnlock(callback: (achievement: Achievement) => void): void;
  public onUnlock(arg: any): void {
    if (typeof arg === 'function') {
      this.onUnlockCallbacks.push(arg);
    }
  }

  public setModifier(key: keyof Modifiers, value: any): void {
    (this.modifiers as any)[key] = value;
  }

  public getModifier(key: keyof Modifiers): number {
    return (this.modifiers as any)[key];
  }

  public exportState(): { id: string, unlocked: boolean }[] {
    return this.achievements.map(a => ({ id: a.id, unlocked: a.unlocked }));
  }

  public importState(state: { id: string, unlocked: boolean }[]): void {
    state.forEach(s => {
      const ach = this.achievements.find(a => a.id === s.id);
      if (ach) ach.unlocked = s.unlocked;
    });
  }

  public getFusionCounts(): Record<number, number> {
    return { ...this.fusionCounts };
  }

  public importFusionCounts(counts: Record<number, number>): void {
    this.fusionCounts = { ...counts };
  }

  // Fusion tracking helper
  private fusionCounts: Record<number, number> = {};
  public recordFusion(tier: number): void {
    this.fusionCounts[tier] = (this.fusionCounts[tier] || 0) + 1;
    if (this.fusionCounts[tier] >= 1) {
      this.unlock(`fusion_first_${tier}`);
    }
    if (this.fusionCounts[tier] >= 10000) {
      if (!this.achievements.find(a => a.id === `fusion_10k_${tier}`)?.unlocked) {
        this.unlock(`fusion_10k_${tier}`);
        this.modifiers.tierFusionMults[tier] = (this.modifiers.tierFusionMults[tier] || 1) * 2;
      }
    }
  }
}
