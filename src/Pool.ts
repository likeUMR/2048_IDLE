import { GameEngine, Direction } from './core/GameEngine';
import { AutoPlayer } from './core/AutoPlayer';
import { Renderer } from './ui/Renderer';
import { BigNumber, BigNumberUtils } from './utils/BigNumber';

export class Pool {
  private engine: GameEngine;
  private autoPlayer: AutoPlayer;
  private renderer: Renderer;
  private wrapper: HTMLElement;
  private active: boolean = false;
  private autoFusion: boolean = true; // Default ON
  private autoUpgrade: boolean = true; // Default ON
  private onFusionCallback: ((maxExp: number) => void) | null = null;
  private lastRate: BigNumber = { m: 0, e: 0 };

  constructor(tier: number, container: HTMLElement) {
    this.engine = new GameEngine(tier);
    this.autoPlayer = new AutoPlayer(this.engine);
    
    // Default Start
    this.autoPlayer.start();
    
    this.wrapper = this.createWrapperFromTemplate();
    container.appendChild(this.wrapper);
    this.renderer = new Renderer(this.wrapper, this.engine);
    
    this.setupInitialDisplay();
    this.setupListeners();
    this.renderer.render();
  }

  private createWrapperFromTemplate(): HTMLElement {
    const template = document.getElementById('pool-template') as HTMLTemplateElement;
    const fragment = template.content.cloneNode(true) as DocumentFragment;
    return fragment.firstElementChild as HTMLElement;
  }

  private setupInitialDisplay(): void {
    const element = this.engine.getElement();
    const titleEl = this.wrapper.querySelector('.pool-title') as HTMLElement;
    titleEl.textContent = `${element.number}. ${element.name} (${element.symbol})`;
    this.updateDisplay({ m: 0, e: 0 });
  }

  public updateDisplay(rate: BigNumber): void {
    this.lastRate = rate;
    const totalEl = this.wrapper.querySelector('.total-value');
    const stockEl = this.wrapper.querySelector('.stock-value');
    const rateEl = this.wrapper.querySelector('.rate-value');
    const fusionOverlay = this.wrapper.querySelector('.fusion-overlay') as HTMLElement;
    const autoFusionBtn = this.wrapper.querySelector('.toggle-auto-fusion') as HTMLButtonElement;
    const upgradeBtn = this.wrapper.querySelector('.upgrade-unit-btn') as HTMLButtonElement;
    const autoUpgradeBtn = this.wrapper.querySelector('.toggle-auto-upgrade') as HTMLButtonElement;
    const upgradeStockBtn = this.wrapper.querySelector('.upgrade-stock-mult-btn') as HTMLButtonElement;
    const upgradeFusionBtn = this.wrapper.querySelector('.upgrade-fusion-mult-btn') as HTMLButtonElement;
    
    const unitEl = this.wrapper.querySelector('.unit-value');
    const costEl = this.wrapper.querySelector('.upgrade-cost');
    const stockMultEl = this.wrapper.querySelector('.stock-mult-value');
    const stockMultCostEl = this.wrapper.querySelector('.stock-mult-cost');
    const fusionMultEl = this.wrapper.querySelector('.fusion-mult-value');
    const fusionMultCostEl = this.wrapper.querySelector('.fusion-mult-cost');
    
    if (totalEl) totalEl.textContent = BigNumberUtils.format(this.engine.getTotalValue());
    if (stockEl) stockEl.textContent = BigNumberUtils.format(this.engine.getStock());
    
    // Unit info
    if (unitEl) unitEl.textContent = Math.pow(2, this.engine.getSpawnExponent()).toString();
    const unitCost = this.getEngine().getUpgradeCost();
    if (costEl) costEl.textContent = BigNumberUtils.format(unitCost);

    // Stock Mult info
    if (stockMultEl) stockMultEl.textContent = this.engine.getStockMultiplier().toString();
    const stockMultCost = this.engine.getStockMultUpgradeCost();
    if (stockMultCostEl) stockMultCostEl.textContent = BigNumberUtils.format(stockMultCost);

    // Fusion Mult info
    if (fusionMultEl) fusionMultEl.textContent = this.engine.getFusionMultiplier().toString();
    const fusionMultCost = this.engine.getFusionMultUpgradeCost();
    if (fusionMultCostEl) fusionMultCostEl.textContent = BigNumberUtils.format(fusionMultCost);

    // rate is now stored and updated
    if (rateEl) rateEl.textContent = BigNumberUtils.format(this.lastRate);
    
    if (autoFusionBtn) {
      autoFusionBtn.textContent = `Fusion: ${this.autoFusion ? 'ON' : 'OFF'}`;
      autoFusionBtn.style.backgroundColor = this.autoFusion ? '#776e65' : '#8f7a66';
    }

    if (autoUpgradeBtn) {
      autoUpgradeBtn.textContent = `Auto: ${this.autoUpgrade ? 'ON' : 'OFF'}`;
      autoUpgradeBtn.style.backgroundColor = this.autoUpgrade ? '#776e65' : '#8f7a66';
    }

    const currentEnergy = this.engine.getEnergy();

    if (upgradeBtn) {
      const canAfford = BigNumberUtils.compare(currentEnergy, unitCost) >= 0;
      upgradeBtn.disabled = !canAfford;
      upgradeBtn.style.opacity = canAfford ? '1' : '0.5';
    }

    if (upgradeStockBtn) {
      const canAfford = BigNumberUtils.compare(currentEnergy, stockMultCost) >= 0;
      upgradeStockBtn.disabled = !canAfford;
      upgradeStockBtn.style.opacity = canAfford ? '1' : '0.5';
    }

    if (upgradeFusionBtn) {
      const canAfford = BigNumberUtils.compare(currentEnergy, fusionMultCost) >= 0;
      upgradeFusionBtn.disabled = !canAfford;
      upgradeFusionBtn.style.opacity = canAfford ? '1' : '0.5';
    }

    // Auto-upgrade logic (only for Unit for now, or all?)
    if (this.autoUpgrade) {
      this.engine.upgradeUnit();
      this.engine.upgradeStockMult();
      this.engine.upgradeFusionMult();
    }

    if (fusionOverlay) {
      const isOver = this.engine.isGameOver();
      fusionOverlay.style.display = isOver ? 'flex' : 'none';
      if (isOver && this.autoFusion && this.onFusionCallback) {
        this.performFusion();
      }
    }
  }

  private performFusion(): void {
    const maxExp = this.engine.getMaxExponent();
    if (this.onFusionCallback) {
      this.onFusionCallback(maxExp);
    }
    this.engine.restart(true); // Preserve stock during fusion
  }

  public getEngine(): GameEngine {
    return this.engine;
  }

  public setupFusion(onFusion: (maxExp: number) => void): void {
    this.onFusionCallback = onFusion;
    const fusionBtn = this.wrapper.querySelector('.fusion-btn-overlay') as HTMLButtonElement;
    fusionBtn.addEventListener('click', () => {
      if (this.engine.isGameOver()) {
        this.performFusion();
      }
    });
  }

  private setupListeners(): void {
    const toggleBtn = this.wrapper.querySelector('.toggle-auto') as HTMLButtonElement;
    const freqInput = this.wrapper.querySelector('.freq-input') as HTMLInputElement;
    const strategySelect = this.wrapper.querySelector('.strategy-select') as HTMLSelectElement;
    const autoFusionBtn = this.wrapper.querySelector('.toggle-auto-fusion') as HTMLButtonElement;
    const upgradeBtn = this.wrapper.querySelector('.upgrade-unit-btn') as HTMLButtonElement;
    const autoUpgradeBtn = this.wrapper.querySelector('.toggle-auto-upgrade') as HTMLButtonElement;
    const upgradeStockBtn = this.wrapper.querySelector('.upgrade-stock-mult-btn') as HTMLButtonElement;
    const upgradeFusionBtn = this.wrapper.querySelector('.upgrade-fusion-mult-btn') as HTMLButtonElement;

    toggleBtn.addEventListener('click', () => {
      if (this.autoPlayer.active) {
        this.autoPlayer.stop();
        toggleBtn.textContent = 'Start Auto';
      } else {
        this.autoPlayer.setFrequency(parseInt(freqInput.value, 10));
        this.autoPlayer.start();
        toggleBtn.textContent = 'Stop Auto';
      }
    });

    freqInput.addEventListener('change', () => {
      if (this.autoPlayer.active) {
        this.autoPlayer.setFrequency(parseInt(freqInput.value, 10));
      }
    });

    strategySelect.addEventListener('change', () => {
      this.autoPlayer.setStrategy(strategySelect.value as any);
    });

    autoFusionBtn.addEventListener('click', () => {
      this.autoFusion = !this.autoFusion;
      this.updateDisplay(this.lastRate);
    });

    upgradeBtn.addEventListener('click', () => {
      this.engine.upgradeUnit();
    });

    autoUpgradeBtn.addEventListener('click', () => {
      this.autoUpgrade = !this.autoUpgrade;
      this.updateDisplay(this.lastRate);
    });

    upgradeStockBtn.addEventListener('click', () => {
      this.engine.upgradeStockMult();
    });

    upgradeFusionBtn.addEventListener('click', () => {
      this.engine.upgradeFusionMult();
    });

    this.wrapper.addEventListener('mouseenter', () => this.setActive(true));
    this.wrapper.addEventListener('mouseleave', () => this.setActive(false));

    this.engine.subscribe(() => {
      // Use the last known rate instead of resetting to 0
      this.updateDisplay(this.lastRate);

      // Update global energy display (only Tier 1)
      if (this.engine.getTier() === 1) {
        const globalScoreEl = document.getElementById('global-score');
        if (globalScoreEl) {
          globalScoreEl.textContent = `Total Energy: ${BigNumberUtils.format(this.engine.getEnergy())}`;
        }
      }
    });
  }

  public setActive(active: boolean): void {
    this.active = active;
    this.wrapper.classList.toggle('active', active);
  }

  public isActive(): boolean {
    return this.active;
  }

  public handleInput(direction: Direction): void {
    if (this.active) {
      this.engine.move(direction);
    }
  }
}
