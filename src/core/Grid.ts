import { Tile } from './Tile';

export type Position = { x: number; y: number };

export class Grid {
  private size: number;
  private cells: (Tile | null)[][];

  constructor(size: number = 4) {
    this.size = size;
    this.cells = this.emptyGrid();
  }

  private emptyGrid(): (Tile | null)[][] {
    const cells: (Tile | null)[][] = [];
    for (let x = 0; x < this.size; x++) {
      const row: (Tile | null)[] = [];
      for (let y = 0; y < this.size; y++) {
        row.push(null);
      }
      cells.push(row);
    }
    return cells;
  }

  getCells(): (Tile | null)[][] {
    return this.cells;
  }

  getSize(): number {
    return this.size;
  }

  insertTile(tile: Tile, pos: Position): void {
    this.cells[pos.x][pos.y] = tile;
  }

  removeTile(pos: Position): void {
    this.cells[pos.x][pos.y] = null;
  }

  getTile(pos: Position): Tile | null {
    if (this.withinBounds(pos)) {
      return this.cells[pos.x][pos.y];
    }
    return null;
  }

  withinBounds(pos: Position): boolean {
    return pos.x >= 0 && pos.x < this.size && pos.y >= 0 && pos.y < this.size;
  }

  availableCells(): Position[] {
    const cells: Position[] = [];
    for (let x = 0; x < this.size; x++) {
      for (let y = 0; y < this.size; y++) {
        if (!this.cells[x][y]) {
          cells.push({ x, y });
        }
      }
    }
    return cells;
  }

  randomAvailableCell(): Position | null {
    const cells = this.availableCells();
    if (cells.length > 0) {
      return cells[Math.floor(Math.random() * cells.length)];
    }
    return null;
  }

  cellsAvailable(): boolean {
    return this.availableCells().length > 0;
  }
}
