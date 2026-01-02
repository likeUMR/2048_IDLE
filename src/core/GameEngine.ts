import { Grid, Position } from './Grid';
import { Tile } from './Tile';
import { BigNumber, BigNumberUtils } from '../utils/BigNumber';
import { ElementInfo, getElementByTier } from '../utils/Elements';

export type Direction = 'up' | 'down' | 'left' | 'right';

export class GameEngine {
  private grid: Grid;
  private size: number = 4;
  private energy: BigNumber = { m: 0, e: 0 };
  private stock: BigNumber = { m: 0, e: 0 };
  private totalValue: BigNumber = { m: 0, e: 0 };
  private gameOver: boolean = false;
  private tier: number;
  private element: ElementInfo;
  private spawnExponent: number = 1; // "Unit" parameter, initial 2^1
  private stockMultExponent: number = 0; // 2^0 = 1
  private fusionMultExponent: number = 0; // 2^0 = 1
  private lastSpawnSuccessful: boolean = false;
  private onStateChange: (() => void)[] = [];

  constructor(tier: number = 1) {
    this.tier = tier;
    this.element = getElementByTier(tier);
    this.grid = new Grid(this.size);
    this.setup();
  }

  public wasLastSpawnSuccessful(): boolean {
    return this.lastSpawnSuccessful;
  }

  public getSpawnExponent(): number {
    return this.spawnExponent;
  }

  public getStockMultiplier(): number {
    return Math.pow(2, this.stockMultExponent);
  }

  public getFusionMultiplier(): number {
    return Math.pow(2, this.fusionMultExponent);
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

  public upgradeUnit(): boolean {
    const cost = this.getUpgradeCost();
    if (BigNumberUtils.compare(this.energy, cost) >= 0) {
      this.energy = BigNumberUtils.add(this.energy, { m: -cost.m, e: cost.e });
      this.spawnExponent += 1;
      this.notifyStateChange();
      return true;
    }
    return false;
  }

  public upgradeStockMult(): boolean {
    const cost = this.getStockMultUpgradeCost();
    if (BigNumberUtils.compare(this.energy, cost) >= 0) {
      this.energy = BigNumberUtils.add(this.energy, { m: -cost.m, e: cost.e });
      this.stockMultExponent += 1;
      this.notifyStateChange();
      return true;
    }
    return false;
  }

  public upgradeFusionMult(): boolean {
    const cost = this.getFusionMultUpgradeCost();
    if (BigNumberUtils.compare(this.energy, cost) >= 0) {
      this.energy = BigNumberUtils.add(this.energy, { m: -cost.m, e: cost.e });
      this.fusionMultExponent += 1;
      this.notifyStateChange();
      return true;
    }
    return false;
  }

  public spendEnergy(amount: BigNumber): boolean {
    if (BigNumberUtils.compare(this.energy, amount) >= 0) {
      this.energy = BigNumberUtils.add(this.energy, { m: -amount.m, e: amount.e });
      this.notifyStateChange();
      return true;
    }
    return false;
  }

  public getTier(): number {
    return this.tier;
  }

  public getElement(): ElementInfo {
    return this.element;
  }

  private setup(): void {
    this.grid = new Grid(this.size);
    this.stock = { m: 0, e: 0 };
    this.totalValue = { m: 0, e: 0 };
    this.gameOver = false;
    this.lastSpawnSuccessful = true; // Initial state allows auto-play
    
    // Initial state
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
      if (this.tier === 2) {
        this.stock = { m: 6, e: 0 };
      }
    }
    
    this.totalValue = { m: 0, e: 0 };
    this.gameOver = false;
    this.lastSpawnSuccessful = true; // Allow auto-play after restart
    
    // If we keep stock, we should try to spawn a tile immediately on the new empty grid
    if (this.stock.m > 0) {
      this.addRandomTile();
    }
    
    this.updateTotalValue();
    this.notifyStateChange();
  }

  public addStock(amount: BigNumber): void {
    if (amount.m === 0) return;
    
    // Apply stock multiplier
    const multipliedAmount = BigNumberUtils.multiply(amount, this.getStockMultiplier());
    this.stock = BigNumberUtils.add(this.stock, multipliedAmount);
    
    // If we are currently stuck (waiting for stock or space), try to spawn now that stock has increased
    if (!this.lastSpawnSuccessful) {
      this.addRandomTile();
    }
    this.notifyStateChange();
  }

  public getStock(): BigNumber {
    return this.stock;
  }

  public getTotalValue(): BigNumber {
    return this.totalValue;
  }

  public addRandomTile(): boolean {
    const spawnValue = BigNumberUtils.fromExponent(this.spawnExponent);
    if (BigNumberUtils.compare(this.stock, spawnValue) >= 0 && this.grid.cellsAvailable()) {
      const pos = this.grid.randomAvailableCell();
      if (pos) {
        this.grid.insertTile(new Tile(this.spawnExponent), pos);
        // stock - spawnValue
        this.stock = BigNumberUtils.add(this.stock, { m: -spawnValue.m, e: spawnValue.e });
        if (this.stock.m < 0 && this.stock.e === 0) this.stock = { m: 0, e: 0 };
        this.updateTotalValue();
        this.lastSpawnSuccessful = true;
        return true;
      }
    }
    return false;
  }

  private updateTotalValue(): void {
    let total: BigNumber = { m: 0, e: 0 };
    const cells = this.grid.getCells();
    for (let x = 0; x < this.size; x++) {
      for (let y = 0; y < this.size; y++) {
        const tile = cells[x][y];
        if (tile) {
          total = BigNumberUtils.add(total, BigNumberUtils.fromExponent(tile.exponent));
        }
      }
    }
    this.totalValue = total;
  }

  public move(direction: Direction): boolean {
    if (this.gameOver) return false;

    this.lastSpawnSuccessful = false; // Reset flag before move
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
            // Merge
            const exponent = tile.exponent;
            const merged = new Tile(exponent + 1);
            this.grid.insertTile(merged, positions.next);
            this.grid.removeTile(cell);
            mergedPositions.add(`${positions.next.x},${positions.next.y}`);
            
            // Energy: classic 2048 mode - add the value of the resulting tile
            const pointsToAdd = BigNumberUtils.fromExponent(exponent + 1);
            this.energy = BigNumberUtils.add(this.energy, pointsToAdd);

            moved = true;
          } else if (positions.farthest.x !== cell.x || positions.farthest.y !== cell.y) {
            // Move
            this.grid.insertTile(tile, positions.farthest);
            this.grid.removeTile(cell);
            moved = true;
          }
        }
      });
    });

    // After movement attempt, always try to spawn if stock allows
    this.addRandomTile();
    this.updateTotalValue();

    if (this.isGameOver() && this.stock.m <= 0) {
      this.gameOver = true;
    }

    this.notifyStateChange();
    return moved;
  }

  // Check if a move is possible in a specific direction without actually moving
  public canMove(direction: Direction): boolean {
    const vector = this.getVector(direction);
    for (let x = 0; x < this.size; x++) {
      for (let y = 0; y < this.size; y++) {
        const cell = { x, y };
        const tile = this.grid.getTile(cell);
        if (tile) {
          const nextPos = { x: x + vector.x, y: y + vector.y };
          if (this.grid.withinBounds(nextPos)) {
            const nextTile = this.grid.getTile(nextPos);
            if (!nextTile || nextTile.exponent === tile.exponent) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  private getVector(direction: Direction): Position {
    const vectors: Record<Direction, Position> = {
      up: { x: -1, y: 0 },
      down: { x: 1, y: 0 },
      left: { x: 0, y: -1 },
      right: { x: 0, y: 1 },
    };
    return vectors[direction];
  }

  private buildTraversals(vector: Position) {
    const traversals: { x: number[]; y: number[] } = { x: [], y: [] };

    for (let pos = 0; pos < this.size; pos++) {
      traversals.x.push(pos);
      traversals.y.push(pos);
    }

    if (vector.x === 1) traversals.x.reverse();
    if (vector.y === 1) traversals.y.reverse();

    return traversals;
  }

  private findFarthestPosition(cell: Position, vector: Position) {
    let previous: Position;

    do {
      previous = cell;
      cell = { x: previous.x + vector.x, y: previous.y + vector.y };
    } while (this.grid.withinBounds(cell) && !this.grid.getTile(cell));

    return {
      farthest: previous,
      next: cell,
    };
  }

  public getGrid(): Grid {
    return this.grid;
  }

  public getMaxExponent(): number {
    let max = 0;
    const cells = this.grid.getCells();
    for (let x = 0; x < this.size; x++) {
      for (let y = 0; y < this.size; y++) {
        const tile = cells[x][y];
        if (tile && tile.exponent > max) {
          max = tile.exponent;
        }
      }
    }
    return max;
  }

  public getEnergy(): BigNumber {
    return this.energy;
  }

  public isOver(): boolean {
    return this.gameOver;
  }

  public subscribe(callback: () => void): void {
    this.onStateChange.push(callback);
  }

  private notifyStateChange(): void {
    this.onStateChange.forEach((cb) => cb());
  }

  public isGameOver(): boolean {
    return !this.grid.cellsAvailable() && !this.tileMatchesAvailable();
  }

  private tileMatchesAvailable(): boolean {
    for (let x = 0; x < this.size; x++) {
      for (let y = 0; y < this.size; y++) {
        const tile = this.grid.getTile({ x, y });
        if (tile) {
          for (const direction of ['up', 'down', 'left', 'right'] as Direction[]) {
            const vector = this.getVector(direction);
            const other = this.grid.getTile({ x: x + vector.x, y: y + vector.y });
            if (other && other.exponent === tile.exponent) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }
}
