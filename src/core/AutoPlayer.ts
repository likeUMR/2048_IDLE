import { GameEngine, Direction } from './GameEngine';

export type AutoStrategy = 'random' | 'cycle' | 'bottom-left';

export class AutoPlayer {
  private engine: GameEngine;
  private timerId: any = null;
  private interval: number = 100; // ms
  private sequenceIndex: number = 0;
  private isRunning: boolean = false;
  private strategy: AutoStrategy = 'random';
  private cycleIndex: number = 0;

  constructor(engine: GameEngine) {
    this.engine = engine;
  }

  public setStrategy(strategy: AutoStrategy): void {
    this.strategy = strategy;
  }

  public getStrategy(): AutoStrategy {
    return this.strategy;
  }

  public setFrequency(ms: number): void {
    this.interval = ms;
    // 关键修复：不再这里调用 stop() 和 start()。
    // 因为 scheduleNext 会在每次 tick 结束后自动读取最新的间隔。
    // 在这里频繁重启定时器会导致 tick 永远无法触发。
  }

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.scheduleNext();
  }

  public stop(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.isRunning = false;
  }

  private scheduleNext(): void {
    if (!this.isRunning) return;
    
    const globalTickRate = (window as any).globalTickRate || 1;
    const adjustedInterval = Math.max(10, this.interval / globalTickRate);
    
    this.timerId = setTimeout(() => {
      this.tick();
      this.scheduleNext();
    }, adjustedInterval);
  }

  private tick(): void {
    if (this.engine.isOver()) {
      return;
    }

    // 关键修复：如果上次发块失败（由于存量不足），
    // 自动操作不应该直接停止，而是应该持续尝试“补发”那个块。
    if (!this.engine.wasLastSpawnSuccessful()) {
      if (this.engine.addRandomTile()) {
        // 补发成功！本次 tick 结束，让玩家看到新生成的块，下次 tick 将执行正常的移动。
        return;
      }
      // 仍然存量不足，继续等待下一次 tick
      return;
    }

    const directions: Direction[] = ['up', 'down', 'left', 'right'];

    switch (this.strategy) {
      case 'random':
        this.executeRandomStrategy(directions);
        break;
      case 'cycle':
        this.executeCycleStrategy(directions);
        break;
      case 'bottom-left':
        this.executeBottomLeftStrategy();
        break;
    }
  }

  private executeRandomStrategy(directions: Direction[]): void {
    const available = [...directions];
    while (available.length > 0) {
      const idx = Math.floor(Math.random() * available.length);
      const dir = available.splice(idx, 1)[0];
      if (this.engine.move(dir)) return;
    }
  }

  private executeCycleStrategy(directions: Direction[]): void {
    for (let i = 0; i < 4; i++) {
      const dir = directions[(this.cycleIndex + i) % 4];
      if (this.engine.move(dir)) {
        this.cycleIndex = (this.cycleIndex + i + 1) % 4;
        return;
      }
    }
  }

  private executeBottomLeftStrategy(): void {
    const preferred = this.sequenceIndex === 0 ? 'down' : 'left';
    const secondary = this.sequenceIndex === 0 ? 'left' : 'down';
    
    if (this.engine.move(preferred as Direction)) {
      this.sequenceIndex = (this.sequenceIndex + 1) % 2;
    } else if (this.engine.move(secondary as Direction)) {
      this.sequenceIndex = (this.sequenceIndex + 1) % 2;
    } else if (this.engine.move('up')) {
      // W as backup
    } else if (this.engine.move('right')) {
      // D as final backup
    }
  }

  public get active(): boolean {
    return this.isRunning;
  }
}
