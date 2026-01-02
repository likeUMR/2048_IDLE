export class Tile {
  private _exponent: number;

  constructor(exponent: number = 1) {
    this._exponent = exponent;
  }

  get exponent(): number {
    return this._exponent;
  }

  set exponent(value: number) {
    this._exponent = value;
  }

  merge(): void {
    this._exponent += 1;
  }

  clone(): Tile {
    return new Tile(this._exponent);
  }
}
