import { Grid, Position } from './Grid';
import { Tile } from './Tile';
import { BigNumber, BigNumberUtils } from '../utils/BigNumber';
import { ElementInfo, getElementByTier } from '../utils/Elements';
import { AchievementManager } from './AchievementManager';
import { getModuleConfig } from '../utils/Config';

export type Direction = 'up' | 'down' | 'left' | 'right';

export class GameEngine {
  private grid: Grid;
  private size: number = 4;
  private energy: { value: BigNumber }; // 引用外部共享能量
  private stock: BigNumber = { m: 0, e: 0 };
  private totalValue: BigNumber = { m: 0, e: 0 };
  private gameOver: boolean = false;
  private tier: number;
  private element: ElementInfo;
  private spawnExponent: number = 1;
  private stockMultExponent: number = 0;
  private fusionMultExponent: number = 0;
  private autoOpLevel: number = 0;
  private autoFusionLevel: number = 0;
  private autoBuyLevel: number = 0;
  private lastSpawnSuccessful: boolean = false;
  private onStateChange: (() => void)[] = [];

  constructor(tier: number = 1, sharedEnergy?: { value: BigNumber }) {
    this.tier = tier;
    this.element = getElementByTier(tier);
    this.grid = new Grid(this.size);
    this.energy = sharedEnergy || { value: { m: 0, e: 0 } };
    this.setup();
  }

  public wasLastSpawnSuccessful(): boolean { return this.lastSpawnSuccessful; }
  public getSpawnExponent(): number { return this.spawnExponent; }
  public getStockMultExponent(): number { return this.stockMultExponent; }
  public getFusionMultExponent(): number { return this.fusionMultExponent; }
  
  public getStockMultiplier(): number { 
    const mods = AchievementManager.getInstance().getModifiers();
    const smCfg = getModuleConfig(this.tier, 'StockMult');
    const base = (smCfg.effectBase || 2) + mods.stockMultBaseAdd;
    const tierMult = mods.tierStockMults[this.tier] || 1;
    return Math.pow(base, this.stockMultExponent) * mods.stockMultTotalMult * tierMult * mods.shopStockMult * mods.globalProductionMult; 
  }

  public getFusionMultiplier(): number { 
    const mods = AchievementManager.getInstance().getModifiers();
    const fmCfg = getModuleConfig(this.tier, 'FusionMult');
    const base = (fmCfg.effectBase || 2) + mods.fusionMultBaseAdd;
    const tierFusionMult = mods.tierFusionMults[this.tier] || 1;
    return Math.pow(base, this.fusionMultExponent) * mods.fusionMultTotalMult * mods.shopFusionMult * tierFusionMult; 
  }

  public getUnitValue(): number {
    const mods = AchievementManager.getInstance().getModifiers();
    const uCfg = getModuleConfig(this.tier, 'Unit');
    const base = (uCfg.effectBase || 2) + mods.unitBaseAdd;
    return Math.pow(base, this.spawnExponent) * mods.unitTotalMult;
  }

  public getAutoOpLevel(): number { return this.autoOpLevel; }
  public getAutoFusionLevel(): number { return this.autoFusionLevel; }
  public getAutoBuyLevel(): number { return this.autoBuyLevel; }

  public getAutoOpFrequency(): number {
    if (this.autoOpLevel === 0) return 0;
    const aoCfg = getModuleConfig(this.tier, 'AutoOp');
    return 5 * Math.pow(aoCfg.effectBase || 1.125, this.autoOpLevel - 1);
  }

  public getUpgradeCost(): BigNumber {
    const multiplier = Math.pow(this.element.upgradeCostGrowth, this.spawnExponent - 1);
    return BigNumberUtils.multiply(this.element.initialUpgradeCost, multiplier);
  }

  public getStockMultUpgradeCost(): BigNumber {
    const multiplier = Math.pow(this.element.stockMultCostGrowth, this.stockMultExponent);
    return BigNumberUtils.multiply(this.element.initialStockMultCost, multiplier);
  }

  public getFusionMultUpgradeCost(): BigNumber {
    const multiplier = Math.pow(this.element.fusionMultCostGrowth, this.fusionMultExponent);
    return BigNumberUtils.multiply(this.element.initialFusionMultCost, multiplier);
  }

  public getAutoOpUpgradeCost(): BigNumber {
    const multiplier = Math.pow(this.element.autoOpCostGrowth, this.autoOpLevel);
    return BigNumberUtils.multiply(this.element.initialAutoOpCost, multiplier);
  }

  public getAutoFusionUpgradeCost(): BigNumber {
    return this.element.initialAutoFusionCost;
  }

  public getAutoBuyUpgradeCost(): BigNumber {
    return this.element.initialAutoBuyCost;
  }

  public upgradeUnit(): boolean {
    const cost = this.getUpgradeCost();
    if (this.spendEnergy(cost)) {
      this.spawnExponent += 1;
      this.notifyStateChange();
      return true;
    }
    return false;
  }

  public upgradeStockMult(): boolean {
    const cost = this.getStockMultUpgradeCost();
    if (this.spendEnergy(cost)) {
      this.stockMultExponent += 1;
      this.notifyStateChange();
      return true;
    }
    return false;
  }

  public upgradeFusionMult(): boolean {
    const cost = this.getFusionMultUpgradeCost();
    if (this.spendEnergy(cost)) {
      this.fusionMultExponent += 1;
      this.notifyStateChange();
      return true;
    }
    return false;
  }

  public upgradeAutoOp(): boolean {
    const cost = this.getAutoOpUpgradeCost();
    if (this.spendEnergy(cost)) {
      this.autoOpLevel += 1;
      this.notifyStateChange();
      return true;
    }
    return false;
  }

  public upgradeAutoFusion(): boolean {
    if (this.autoFusionLevel > 0) return false;
    const cost = this.getAutoFusionUpgradeCost();
    if (this.spendEnergy(cost)) {
      this.autoFusionLevel = 1;
      this.notifyStateChange();
      return true;
    }
    return false;
  }

  public upgradeAutoBuy(): boolean {
    if (this.autoBuyLevel > 0) return false;
    const cost = this.getAutoBuyUpgradeCost();
    if (this.spendEnergy(cost)) {
      this.autoBuyLevel = 1;
      this.notifyStateChange();
      return true;
    }
    return false;
  }

  public performAutoBuy(): boolean {
    if (this.autoBuyLevel === 0) return false;
    
    let boughtAnything = false;
    let keepBuying = true;

    while (keepBuying) {
      keepBuying = false;
      const upgrades = [
        { cost: this.getUpgradeCost(), act: () => this.upgradeUnit() },
        { cost: this.getStockMultUpgradeCost(), act: () => this.upgradeStockMult() },
        { cost: this.getFusionMultUpgradeCost(), act: () => this.upgradeFusionMult() },
        { cost: this.getAutoOpUpgradeCost(), act: () => this.upgradeAutoOp() },
        { cost: this.autoFusionLevel === 0 ? this.getAutoFusionUpgradeCost() : { m: 9, e: 999 }, act: () => this.upgradeAutoFusion() }
      ];

      // Find cheapest upgrade
      let cheapestIndex = -1;
      let minCost: BigNumber = { m: 9, e: 999 };

      for (let i = 0; i < upgrades.length; i++) {
        if (BigNumberUtils.compare(upgrades[i].cost, minCost) < 0) {
          minCost = upgrades[i].cost;
          cheapestIndex = i;
        }
      }

      if (cheapestIndex !== -1 && BigNumberUtils.compare(this.energy.value, minCost) >= 0) {
        if (upgrades[cheapestIndex].act()) {
          boughtAnything = true;
          keepBuying = true;
        }
      }
    }
    return boughtAnything;
  }

  public spendEnergy(amount: BigNumber): boolean {
    if (BigNumberUtils.compare(this.energy.value, amount) >= 0) {
      this.energy.value = BigNumberUtils.add(this.energy.value, { m: -amount.m, e: amount.e });
      this.notifyStateChange();
      return true;
    }
    return false;
  }

  public getTier(): number { return this.tier; }
  public getElement(): ElementInfo { return this.element; }
  public getEnergy(): BigNumber { return this.energy.value; }

  private setup(): void {
    this.grid = new Grid(this.size);
    this.stock = { m: 0, e: 0 };
    this.totalValue = { m: 0, e: 0 };
    this.gameOver = false;
    this.lastSpawnSuccessful = true;
    if (this.tier === 2) {
      this.stock = { m: 6, e: 0 };
      this.addRandomTile();
    }
    this.updateTotalValue();
    this.notifyStateChange();
  }

  public restart(keepStock: boolean = false): void {
    this.grid = new Grid(this.size);
    if (!keepStock) {
      this.stock = { m: 0, e: 0 };
      if (this.tier === 2) this.stock = { m: 6, e: 0 };
    }
    this.totalValue = { m: 0, e: 0 };
    this.gameOver = false;
    this.lastSpawnSuccessful = true;
    if (this.stock.m > 0) this.addRandomTile();
    this.updateTotalValue();
    this.notifyStateChange();
  }

  public addStock(amount: BigNumber): void {
    if (amount.m === 0) return;
    const multipliedAmount = BigNumberUtils.multiply(amount, this.getStockMultiplier());
    this.stock = BigNumberUtils.add(this.stock, multipliedAmount);
    this.notifyStateChange();
  }

  public addRawStock(amount: BigNumber): void {
    if (amount.m === 0) return;
    this.stock = BigNumberUtils.add(this.stock, amount);
    this.notifyStateChange();
  }

  public getStock(): BigNumber { return this.stock; }
  public getTotalValue(): BigNumber { return this.totalValue; }

  public addRandomTile(): boolean {
    const spawnValue = BigNumberUtils.fromExponent(this.spawnExponent);
    if (BigNumberUtils.compare(this.stock, spawnValue) >= 0 && this.grid.cellsAvailable()) {
      const pos = this.grid.randomAvailableCell();
      if (pos) {
        this.grid.insertTile(new Tile(this.spawnExponent), pos);
        this.stock = BigNumberUtils.add(this.stock, { m: -spawnValue.m, e: spawnValue.e });
        if (this.stock.m < 0 && this.stock.e === 0) this.stock = { m: 0, e: 0 };
        this.updateTotalValue();
        this.lastSpawnSuccessful = true;
        return true;
      }
    }
    this.lastSpawnSuccessful = false;
    return false;
  }

  private updateTotalValue(): void {
    let total: BigNumber = { m: 0, e: 0 };
    const cells = this.grid.getCells();
    for (let x = 0; x < this.size; x++) {
      for (let y = 0; y < this.size; y++) {
        const tile = cells[x][y];
        if (tile) {
          const mods = AchievementManager.getInstance().getModifiers();
          const uCfg = getModuleConfig(this.tier, 'Unit');
          const base = (uCfg.effectBase || 2) + mods.unitBaseAdd;
          const val = BigNumberUtils.fromNumber(Math.pow(base, tile.exponent) * mods.unitTotalMult);
          total = BigNumberUtils.add(total, val);
        }
      }
    }
    this.totalValue = total;
  }

  public move(direction: Direction): boolean {
    if (this.gameOver) return false;
    const vector = this.getVector(direction);
    const traversals = this.buildTraversals(vector);
    let moved = false;
    const mergedPositions: Set<string> = new Set();

    traversals.x.forEach((x) => {
      traversals.y.forEach((y) => {
        const cell = { x, y };
        const tile = this.grid.getTile(cell);
        if (tile) {
          const positions = this.findFarthestPosition(cell, vector);
          const next = this.grid.getTile(positions.next);
          if (next && next.exponent === tile.exponent && !mergedPositions.has(`${positions.next.x},${positions.next.y}`)) {
            const merged = new Tile(tile.exponent + 1);
            this.grid.insertTile(merged, positions.next);
            this.grid.removeTile(cell);
            mergedPositions.add(`${positions.next.x},${positions.next.y}`);
            if (this.tier === 1) {
              const mods = AchievementManager.getInstance().getModifiers();
              const base = 2 + mods.unitBaseAdd;
              const points = BigNumberUtils.fromNumber(Math.pow(base, tile.exponent + 1) * mods.unitTotalMult * mods.energyTotalMult * mods.globalProductionMult);
              this.energy.value = BigNumberUtils.add(this.energy.value, points);
            }
            moved = true;
          } else if (positions.farthest.x !== cell.x || positions.farthest.y !== cell.y) {
            this.grid.insertTile(tile, positions.farthest);
            this.grid.removeTile(cell);
            moved = true;
          }
        }
      });
    });

    this.addRandomTile();
    this.updateTotalValue();
    if (this.isGameOver() && this.stock.m <= 0) this.gameOver = true;
    this.notifyStateChange();
    return moved;
  }

  public canMove(direction: Direction): boolean {
    const vector = this.getVector(direction);
    for (let x = 0; x < this.size; x++) {
      for (let y = 0; y < this.size; y++) {
        const tile = this.grid.getTile({ x, y });
        if (tile) {
          const nextPos = { x: x + vector.x, y: y + vector.y };
          if (this.grid.withinBounds(nextPos)) {
            const nextTile = this.grid.getTile(nextPos);
            if (!nextTile || nextTile.exponent === tile.exponent) return true;
          }
        }
      }
    }
    return false;
  }

  public exportState() {
    return {
      stock: this.stock,
      spawnExponent: this.spawnExponent,
      stockMultExponent: this.stockMultExponent,
      fusionMultExponent: this.fusionMultExponent,
      autoOpLevel: this.autoOpLevel,
      autoFusionLevel: this.autoFusionLevel,
      autoBuyLevel: this.autoBuyLevel,
      grid: this.grid.getCells().map(row => row.map(cell => cell ? cell.exponent : null))
    };
  }

  public importState(state: any) {
    this.stock = state.stock;
    this.spawnExponent = state.spawnExponent;
    this.stockMultExponent = state.stockMultExponent;
    this.fusionMultExponent = state.fusionMultExponent;
    this.autoOpLevel = state.autoOpLevel;
    this.autoFusionLevel = state.autoFusionLevel;
    this.autoBuyLevel = state.autoBuyLevel;
    
    this.grid = new Grid(this.size);
    for (let x = 0; x < this.size; x++) {
      for (let y = 0; y < this.size; y++) {
        const exponent = state.grid[x][y];
        if (exponent !== null) {
          this.grid.insertTile(new Tile(exponent), { x, y });
        }
      }
    }
    this.updateTotalValue();
    this.notifyStateChange();
  }

  private getVector(direction: Direction): Position {
    const vectors: Record<Direction, Position> = { up: { x: -1, y: 0 }, down: { x: 1, y: 0 }, left: { x: 0, y: -1 }, right: { x: 0, y: 1 } };
    return vectors[direction];
  }

  private buildTraversals(vector: Position) {
    const traversals: { x: number[]; y: number[] } = { x: [], y: [] };
    for (let pos = 0; pos < this.size; pos++) { traversals.x.push(pos); traversals.y.push(pos); }
    if (vector.x === 1) traversals.x.reverse();
    if (vector.y === 1) traversals.y.reverse();
    return traversals;
  }

  private findFarthestPosition(cell: Position, vector: Position) {
    let previous: Position;
    do { previous = cell; cell = { x: previous.x + vector.x, y: previous.y + vector.y }; }
    while (this.grid.withinBounds(cell) && !this.grid.getTile(cell));
    return { farthest: previous, next: cell };
  }

  public getGrid(): Grid { return this.grid; }
  public getMaxExponent(): number {
    let max = 0;
    const cells = this.grid.getCells();
    for (let x = 0; x < this.size; x++) {
      for (let y = 0; y < this.size; y++) {
        const tile = cells[x][y];
        if (tile && tile.exponent > max) max = tile.exponent;
      }
    }
    return max;
  }

  public isOver(): boolean { return this.gameOver; }
  public subscribe(callback: () => void): void { this.onStateChange.push(callback); }
  private notifyStateChange(): void { this.onStateChange.forEach((cb) => cb()); }
  public isGameOver(): boolean {
    if (this.grid.cellsAvailable()) return false;
    for (let x = 0; x < this.size; x++) {
      for (let y = 0; y < this.size; y++) {
        const tile = this.grid.getTile({ x, y });
        if (tile) {
          for (const direction of ['up', 'down', 'left', 'right'] as Direction[]) {
            const vector = this.getVector(direction);
            const other = this.grid.getTile({ x: x + vector.x, y: y + vector.y });
            if (other && other.exponent === tile.exponent) return false;
          }
        }
      }
    }
    return true;
  }

  public fillWithAlternatingTiles(): void {
    this.grid = new Grid(this.size);
    for (let x = 0; x < this.size; x++) {
      for (let y = 0; y < this.size; y++) {
        // Alternating 2 (exp 1) and 4 (exp 2) to ensure no merges possible
        // Pattern:
        // 2 4 2 4
        // 4 2 4 2
        // 2 4 2 4
        // 4 2 4 2
        const exponent = ((x + y) % 2 === 0) ? 1 : 2;
        this.grid.insertTile(new Tile(exponent), { x, y });
      }
    }
    this.stock = { m: 0, e: 0 };
    this.updateTotalValue();
    this.notifyStateChange();
  }
}
