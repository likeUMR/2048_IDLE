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
    
    if (totalEl) totalEl.textContent = BigNumberUtils.format(this.engine.getTotalValue());
    if (stockEl) stockEl.textContent = BigNumberUtils.format(this.engine.getStock());
    
    // rate is now stored and updated
    if (rateEl) rateEl.textContent = BigNumberUtils.format(this.lastRate);
    
    if (autoFusionBtn) {
      autoFusionBtn.textContent = `Auto Fusion: ${this.autoFusion ? 'ON' : 'OFF'}`;
      autoFusionBtn.style.backgroundColor = this.autoFusion ? '#776e65' : '#8f7a66';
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
      this.updateDisplay({ m: 0, e: 0 });
    });

    this.wrapper.addEventListener('mouseenter', () => this.setActive(true));
    this.wrapper.addEventListener('mouseleave', () => this.setActive(false));

    this.engine.subscribe(() => {
      // Use the last known rate instead of resetting to 0
      this.updateDisplay(this.lastRate);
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
