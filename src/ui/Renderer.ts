import { GameEngine } from '../core/GameEngine';

export class Renderer {
  private container: HTMLElement;
  private engine: GameEngine;

  constructor(wrapper: HTMLElement, engine: GameEngine) {
    this.engine = engine;
    
    const container = wrapper.querySelector('.game-container') as HTMLElement;
    if (!container) throw new Error('Game container not found in wrapper');
    this.container = container;

    this.engine.subscribe(() => this.render());
  }

  public render(): void {
    const gridLayer = this.container.querySelector('.grid-layer') as HTMLElement;
    gridLayer.innerHTML = '';
    
    const grid = this.engine.getGrid();
    const size = grid.getSize();
    const cells = grid.getCells();

    gridLayer.style.display = 'grid';
    gridLayer.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
    gridLayer.style.gridTemplateRows = `repeat(${size}, 1fr)`;
    gridLayer.style.gap = 'var(--cell-gap)';
    gridLayer.style.backgroundColor = '#bbada0';
    gridLayer.style.padding = 'var(--cell-gap)';
    gridLayer.style.borderRadius = 'var(--border-radius)';
    gridLayer.style.boxSizing = 'border-box';

    const tileTemplate = document.getElementById('tile-template') as HTMLTemplateElement;

    for (let x = 0; x < size; x++) {
      for (let y = 0; y < size; y++) {
        const tile = cells[x][y];
        const cellElement = document.createElement('div');
        this.applyCellStyle(cellElement);

        if (tile) {
          const fragment = tileTemplate.content.cloneNode(true) as DocumentFragment;
          const symbolEl = fragment.querySelector('.tile-symbol') as HTMLElement;
          const valueEl = fragment.querySelector('.tile-value') as HTMLElement;

          const elementInfo = this.engine.getElement();
          symbolEl.textContent = elementInfo.symbol;
          valueEl.textContent = Math.pow(2, tile.exponent).toString();

          cellElement.appendChild(fragment);
          this.applyTileStyle(cellElement, tile.exponent);
        }

        gridLayer.appendChild(cellElement);
      }
    }
  }

  private applyCellStyle(el: HTMLElement): void {
    el.style.position = 'relative';
    el.style.width = '100%';
    el.style.height = '100%';
    el.style.backgroundColor = 'rgba(238, 228, 218, 0.35)';
    el.style.borderRadius = 'calc(var(--border-radius) * 0.5)';
    el.style.display = 'flex';
    el.style.alignItems = 'center';
    el.style.justifyContent = 'center';
    el.style.fontSize = '4vmin'; // Consistent relative font size
    el.style.fontWeight = 'bold';
    el.style.color = '#776e65';
    el.style.fontFamily = 'Arial, sans-serif';
    el.style.lineHeight = '1';
  }

  private applyTileStyle(el: HTMLElement, exponent: number): void {
    const colors: Record<number, { bg: string; text: string }> = {
      1: { bg: '#eee4da', text: '#776e65' },
      2: { bg: '#ede0c8', text: '#776e65' },
      3: { bg: '#f2b179', text: '#f9f6f2' },
      4: { bg: '#f59563', text: '#f9f6f2' },
      5: { bg: '#f67c5f', text: '#f9f6f2' },
      6: { bg: '#f65e3b', text: '#f9f6f2' },
      7: { bg: '#edcf72', text: '#f9f6f2' },
      8: { bg: '#edcc61', text: '#f9f6f2' },
      9: { bg: '#edc850', text: '#f9f6f2' },
      10: { bg: '#edc53f', text: '#f9f6f2' },
      11: { bg: '#edc22e', text: '#f9f6f2' },
    };

    const style = colors[exponent] || { bg: '#3c3a32', text: '#f9f6f2' };
    el.style.backgroundColor = style.bg;
    el.style.color = style.text;
  }
}
