import { BigNumber, BigNumberUtils } from '../utils/BigNumber';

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
  tierStockMults: Record<number, number>; // New: Tier specific multipliers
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

  private initAchievements() {
    // Tier fusions
    for (let tier = 1; tier <= 5; tier++) {
      this.achievements.push({
        id: `fusion_first_${tier}`,
        name: `Beginner Alchemist - Tier ${tier}`,
        description: `Perform your first Fusion in Tier ${tier}.`,
        unlocked: false,
        isStarred: false,
      });
      this.achievements.push({
        id: `fusion_10k_${tier}`,
        name: `Grand Master - Tier ${tier}`,
        description: `Perform 10,000 Fusions in Tier ${tier}.`,
        unlocked: false,
        isStarred: true,
        bonusText: "Extra reward coming soon",
      });
    }

    // Big Bang achievements
    for (let tier = 3; tier <= 5; tier++) {
      this.achievements.push({
        id: `big_bang_${tier}`,
        name: `The Great Creator - Tier ${tier}`,
        description: `Trigger a Big Bang while Tier ${tier} is the highest element.`,
        unlocked: false,
        isStarred: true,
        bonusText: "Unlocks next element + Tier boost",
      });
    }

    // Global Victory achievement
    this.achievements.push({
      id: `global_victory`,
      name: `Cosmic Architect`,
      description: `Unlock all elements and achieve ultimate stability.`,
      unlocked: false,
      isStarred: true,
      bonusText: "The ultimate reward",
    });

    // Navigation
    this.achievements.push({
      id: `visit_achievements`,
      name: `Curiosity`,
      description: `Enter the Achievement interface for the first time.`,
      unlocked: false,
      isStarred: false,
    });
  }

  public getAchievements(): Achievement[] {
    return this.achievements;
  }

  public getModifiers(): Modifiers {
    const unlockedCount = this.achievements.filter(a => a.unlocked).length;
    const energyMult = Math.pow(1.03, unlockedCount) * this.modifiers.energyTotalMult * this.modifiers.shopEnergyMult;
    
    return {
      ...this.modifiers,
      energyTotalMult: energyMult
    };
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

  public setModifier(key: keyof Modifiers, value: number): void {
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
      this.unlock(`fusion_10k_${tier}`);
    }
  }
}
