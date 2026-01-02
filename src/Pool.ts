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
  private autoFusion: boolean = true; 
  private autoUpgrade: boolean = true; 
  private onFusionCallback: ((maxExp: number) => void) | null = null;
  private lastRate: BigNumber = { m: 0, e: 0 };

  constructor(tier: number, container: HTMLElement, sharedEnergy: { value: BigNumber }) {
    this.engine = new GameEngine(tier, sharedEnergy);
    this.autoPlayer = new AutoPlayer(this.engine);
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
    
    const autoFusionToggle = this.wrapper.querySelector('.toggle-auto-fusion') as HTMLButtonElement;
    const autoUpgradeToggle = this.wrapper.querySelector('.toggle-auto-upgrade') as HTMLButtonElement;
    const autoOpToggle = this.wrapper.querySelector('.toggle-auto') as HTMLButtonElement;
    const automationRow = this.wrapper.querySelector('.automation-toggles') as HTMLElement;

    const upgradeUnitBtn = this.wrapper.querySelector('.upgrade-unit-btn') as HTMLButtonElement;
    const upgradeStockBtn = this.wrapper.querySelector('.upgrade-stock-mult-btn') as HTMLButtonElement;
    const upgradeFusionBtn = this.wrapper.querySelector('.upgrade-fusion-mult-btn') as HTMLButtonElement;
    const upgradeAutoOpBtn = this.wrapper.querySelector('.upgrade-auto-op-btn') as HTMLButtonElement;
    const upgradeAutoFusionBtn = this.wrapper.querySelector('.upgrade-auto-fusion-btn') as HTMLButtonElement;
    
    const unitEl = this.wrapper.querySelector('.unit-value');
    const costEl = this.wrapper.querySelector('.upgrade-cost');
    const stockMultEl = this.wrapper.querySelector('.stock-mult-value');
    const stockMultCostEl = this.wrapper.querySelector('.stock-mult-cost');
    const fusionMultEl = this.wrapper.querySelector('.fusion-mult-value');
    const fusionMultCostEl = this.wrapper.querySelector('.fusion-mult-cost');
    
    const autoOpEl = this.wrapper.querySelector('.auto-op-value');
    const autoOpCostEl = this.wrapper.querySelector('.auto-op-cost');
    const autoFusionEl = this.wrapper.querySelector('.auto-fusion-value');
    const autoFusionCostEl = this.wrapper.querySelector('.auto-fusion-cost');

    if (totalEl) totalEl.textContent = BigNumberUtils.format(this.engine.getTotalValue());
    if (stockEl) stockEl.textContent = BigNumberUtils.format(this.engine.getStock());
    if (rateEl) rateEl.textContent = BigNumberUtils.format(this.lastRate);
    
    if (unitEl) unitEl.textContent = Math.pow(2, this.engine.getSpawnExponent()).toString();
    const unitCost = this.engine.getUpgradeCost();
    if (costEl) costEl.textContent = BigNumberUtils.format(unitCost);

    if (stockMultEl) stockMultEl.textContent = this.engine.getStockMultiplier().toString();
    const stockMultCost = this.engine.getStockMultUpgradeCost();
    if (stockMultCostEl) stockMultCostEl.textContent = BigNumberUtils.format(stockMultCost);

    if (fusionMultEl) fusionMultEl.textContent = this.engine.getFusionMultiplier().toString();
    const fusionMultCost = this.engine.getFusionMultUpgradeCost();
    if (fusionMultCostEl) fusionMultCostEl.textContent = BigNumberUtils.format(fusionMultCost);

    const autoOpLevel = this.engine.getAutoOpLevel();
    if (autoOpEl) autoOpEl.textContent = autoOpLevel === 0 ? 'Locked' : `${this.engine.getAutoOpFrequency().toFixed(1)}/s`;
    const autoOpCost = this.engine.getAutoOpUpgradeCost();
    if (autoOpCostEl) autoOpCostEl.textContent = BigNumberUtils.format(autoOpCost);
    if (upgradeAutoOpBtn) upgradeAutoOpBtn.textContent = autoOpLevel === 0 ? 'Unlock' : 'Upgrade';

    const autoFusionLevel = this.engine.getAutoFusionLevel();
    if (autoFusionEl) autoFusionEl.textContent = autoFusionLevel === 0 ? 'Locked' : 'Unlocked';
    const autoFusionCost = this.engine.getAutoFusionUpgradeCost();
    if (autoFusionCostEl) autoFusionCostEl.textContent = BigNumberUtils.format(autoFusionCost);
    if (upgradeAutoFusionBtn) upgradeAutoFusionBtn.style.display = autoFusionLevel === 0 ? 'inline-block' : 'none';

    const currentEnergy = this.engine.getEnergy();
    const globalAutoPlay = (window as any).isGlobalAutoPlayEnabled;

    const updateBtnState = (btn: HTMLButtonElement | null, cost: BigNumber) => {
      if (!btn) return;
      const canAfford = BigNumberUtils.compare(currentEnergy, cost) >= 0;
      btn.disabled = !canAfford;
      btn.style.opacity = canAfford ? '1' : '0.5';
      btn.classList.toggle('affordable', canAfford);
    };

    updateBtnState(upgradeUnitBtn, unitCost);
    updateBtnState(upgradeStockBtn, stockMultCost);
    updateBtnState(upgradeFusionBtn, fusionMultCost);
    updateBtnState(upgradeAutoOpBtn, autoOpCost);
    updateBtnState(upgradeAutoFusionBtn, autoFusionCost);

    if (automationRow) automationRow.style.display = (autoOpLevel > 0 || autoFusionLevel > 0) ? 'flex' : 'none';

    if (autoFusionToggle) {
      const unlocked = autoFusionLevel > 0;
      autoFusionToggle.style.display = unlocked ? 'inline-block' : 'none';
      const actualAutoFusion = (globalAutoPlay && unlocked) || (unlocked && this.autoFusion);
      autoFusionToggle.textContent = `Fusion: ${actualAutoFusion ? 'ON' : 'OFF'}`;
      autoFusionToggle.style.backgroundColor = actualAutoFusion ? '#776e65' : '#8f7a66';
    }

    if (autoUpgradeToggle) {
      autoUpgradeToggle.textContent = `Auto Up: ${this.autoUpgrade ? 'ON' : 'OFF'}`;
      autoUpgradeToggle.style.backgroundColor = this.autoUpgrade ? '#776e65' : '#8f7a66';
    }

    if (autoOpToggle) {
      const unlocked = autoOpLevel > 0;
      autoOpToggle.style.display = unlocked ? 'inline-block' : 'none';
      const actualAutoOp = (globalAutoPlay && unlocked) || (unlocked && this.autoPlayer.active);
      autoOpToggle.textContent = `Auto Op: ${actualAutoOp ? 'ON' : 'OFF'}`;
      autoOpToggle.style.backgroundColor = actualAutoOp ? '#776e65' : '#8f7a66';
    }

    const effectiveAutoOp = globalAutoPlay || autoOpLevel > 0;
    if (effectiveAutoOp) {
      const level = Math.max(1, autoOpLevel);
      const baseFreq = 5 * Math.pow(1.125, level - 1);
      // AutoPlayer 必须加快频率以匹配时间流速，否则产出堆积
      this.autoPlayer.setFrequency(1000 / (baseFreq * (window as any).globalTickRate));
      if (!this.autoPlayer.active) this.autoPlayer.start();
      
      // 如果当前棋盘没有 Tile 且有存量，强制补发一个，防止死等 AutoPlayer 的下个 Tick
      if (this.engine.getGrid().availableCells().length === 16 && this.engine.getStock().m > 0) {
        this.engine.addRandomTile();
      }
    } else {
      this.autoPlayer.stop();
    }

    if (this.autoUpgrade) {
      this.engine.upgradeUnit();
      this.engine.upgradeStockMult();
      this.engine.upgradeFusionMult();
      this.engine.upgradeAutoOp();
      this.engine.upgradeAutoFusion();
    }

    if (fusionOverlay) {
      const isOver = this.engine.isGameOver();
      fusionOverlay.style.display = isOver ? 'flex' : 'none';
      const effectiveAutoFusion = globalAutoPlay || (autoFusionLevel > 0 && this.autoFusion);
      if (isOver && effectiveAutoFusion && this.onFusionCallback) this.performFusion();
    }
  }

  private performFusion(): void {
    const maxExp = this.engine.getMaxExponent();
    if (this.onFusionCallback) this.onFusionCallback(maxExp);
    this.engine.restart(true); 
  }

  public getEngine(): GameEngine { return this.engine; }
  public setupFusion(onFusion: (maxExp: number) => void): void {
    this.onFusionCallback = onFusion;
    const fusionBtn = this.wrapper.querySelector('.fusion-btn-overlay') as HTMLButtonElement;
    fusionBtn.addEventListener('click', () => { if (this.engine.isGameOver()) this.performFusion(); });
  }

  private setupListeners(): void {
    const toggleBtn = this.wrapper.querySelector('.toggle-auto') as HTMLButtonElement;
    const autoFusionToggle = this.wrapper.querySelector('.toggle-auto-fusion') as HTMLButtonElement;
    const autoUpgradeToggle = this.wrapper.querySelector('.toggle-auto-upgrade') as HTMLButtonElement;
    const upgradeUnitBtn = this.wrapper.querySelector('.upgrade-unit-btn') as HTMLButtonElement;
    const upgradeStockBtn = this.wrapper.querySelector('.upgrade-stock-mult-btn') as HTMLButtonElement;
    const upgradeFusionBtn = this.wrapper.querySelector('.upgrade-fusion-mult-btn') as HTMLButtonElement;
    const upgradeAutoOpBtn = this.wrapper.querySelector('.upgrade-auto-op-btn') as HTMLButtonElement;
    const upgradeAutoFusionBtn = this.wrapper.querySelector('.upgrade-auto-fusion-btn') as HTMLButtonElement;

    toggleBtn.addEventListener('click', () => {
      if (this.autoPlayer.active) this.autoPlayer.stop();
      else if (this.engine.getAutoOpLevel() > 0) this.autoPlayer.start();
      this.updateDisplay(this.lastRate);
    });
    autoFusionToggle.addEventListener('click', () => { this.autoFusion = !this.autoFusion; this.updateDisplay(this.lastRate); });
    autoUpgradeToggle.addEventListener('click', () => { this.autoUpgrade = !this.autoUpgrade; this.updateDisplay(this.lastRate); });
    upgradeUnitBtn.addEventListener('click', () => this.engine.upgradeUnit());
    upgradeStockBtn.addEventListener('click', () => this.engine.upgradeStockMult());
    upgradeFusionBtn.addEventListener('click', () => this.engine.upgradeFusionMult());
    upgradeAutoOpBtn.addEventListener('click', () => this.engine.upgradeAutoOp());
    upgradeAutoFusionBtn.addEventListener('click', () => this.engine.upgradeAutoFusion());
    this.wrapper.addEventListener('mouseenter', () => this.setActive(true));
    this.wrapper.addEventListener('mouseleave', () => this.setActive(false));
    this.engine.subscribe(() => this.updateDisplay(this.lastRate));
  }

  public setActive(active: boolean): void { this.active = active; this.wrapper.classList.toggle('active', active); }
  public isActive(): boolean { return this.active; }
  public handleInput(direction: Direction): void { if (this.active) this.engine.move(direction); }
}
