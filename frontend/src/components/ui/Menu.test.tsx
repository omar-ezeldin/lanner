import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Menu, pointBelow, type MenuPoint } from './Menu';

// jsdom lays nothing out: the menu gets its size from here, and says so as a browser would
let height = 52;
const grown: Array<() => void> = [];
beforeEach(() => {
  height = 52;
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => 316);
  vi.stubGlobal('ResizeObserver', class {
    constructor(private tell: () => void) {}
    observe() {
      grown.push(this.tell);
    }
    unobserve() {}
    disconnect() {
      grown.splice(grown.indexOf(this.tell), 1);
    }
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  grown.length = 0;
});

const grow = (to: number) => act(() => {
  height = to;
  for (const tell of [...grown]) tell();
});
const open = (at: MenuPoint) => {
  render(<Menu at={at} label="React" onClose={() => {}}>x</Menu>);
  return screen.getByRole('menu');
};
const top = (el: HTMLElement) => parseFloat(el.style.top);

it('a menu that grows over the edge of the window goes up instead', () => {
  const low = window.innerHeight - 100;
  const menu = open({ x: 20, y: low, over: low - 40 });
  expect(top(menu)).toBe(low);
  grow(348);
  // Above what it was opened from, which stays in sight
  expect(top(menu) + 348).toBe(low - 40);
});

it('one with room under it stays where it is', () => {
  const menu = open({ x: 20, y: 60, over: 20 });
  grow(348);
  expect(top(menu)).toBe(60);
});

it('it stays in the window when there is room on neither side, or the window gets smaller', () => {
  const was = window.innerHeight;
  const menu = open({ x: 20, y: 300, over: 260 });
  window.innerHeight = 520;
  grow(348);
  act(() => void window.dispatchEvent(new Event('resize')));
  expect(top(menu)).toBeGreaterThanOrEqual(8);
  expect(top(menu) + 348).toBeLessThanOrEqual(520 - 8);
  window.innerHeight = was;
});

it('a few pixels short, it moves up by those and not to the other end', () => {
  const y = window.innerHeight - 348 - 8 + 3;
  const menu = open({ x: 20, y, over: 100 });
  grow(348);
  expect(top(menu)).toBe(y - 3);
});

it('a button gives both of its edges', () => {
  const button = document.createElement('button');
  button.getBoundingClientRect = () => ({ left: 10, right: 42, top: 700, bottom: 732, width: 32, height: 32 }) as DOMRect;
  expect(pointBelow(button)).toMatchObject({ x: 10, y: 736, over: 696 });
});
