import { Grid, Position } from './Grid';
import { Tile } from './Tile';
import { BigNumber, BigNumberUtils } from '../utils/BigNumber';
import { ElementInfo, getElementByTier } from '../utils/Elements';

export type Direction = 'up' | 'down' | 'left' | 'right';

export class GameEngine {
  private grid: Grid;
  private size: number = 4;
  private score: BigNumber = { m: 0, e: 0 };
  private stock: BigNumber = { m: 0, e: 0 };
  private totalValue: BigNumber = { m: 0, e: 0 };
  private gameOver: boolean = false;
  private tier: number;
  private element: ElementInfo;
  private onStateChange: (() => void)[] = [];

  constructor(tier: number = 1) {
    this.tier = tier;
    this.element = getElementByTier(tier);
    this.grid = new Grid(this.size);
    this.setup();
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
    
    // Initial state
    if (this.tier === 2) {
      this.stock = { m: 1, e: 0 };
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
        this.stock = { m: 1, e: 0 };
      }
    }
    
    this.totalValue = { m: 0, e: 0 };
    this.gameOver = false;
    
    // If we keep stock, we should try to spawn a tile immediately on the new empty grid
    if (this.stock.m > 0) {
      this.addRandomTile();
    }
    
    this.updateTotalValue();
    this.notifyStateChange();
  }

  public addStock(amount: BigNumber): void {
    if (amount.m === 0) return;
    const oldStockM = this.stock.m;
    this.stock = BigNumberUtils.add(this.stock, amount);
    
    // If stock becomes positive from zero, try to spawn
    if (oldStockM === 0 && this.stock.m > 0) {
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

  public addRandomTile(): void {
    if (this.stock.m >= 1 && this.grid.cellsAvailable()) {
      const pos = this.grid.randomAvailableCell();
      if (pos) {
        this.grid.insertTile(new Tile(1), pos);
        // stock - 1
        this.stock = BigNumberUtils.add(this.stock, { m: -1, e: 0 });
        if (this.stock.m < 0) this.stock = { m: 0, e: 0 };
        this.updateTotalValue();
      }
    }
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
            
            // Score: classic 2048 mode - add the value of the resulting tile
            // If two tiles with exponent x merge, they form a tile with exponent x+1
            // Score added = 2^(exponent + 1)
            const pointsToAdd = BigNumberUtils.fromExponent(exponent + 1);
            this.score = BigNumberUtils.add(this.score, pointsToAdd);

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

  public getScore(): BigNumber {
    return this.score;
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

