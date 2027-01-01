import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { expect, it } from 'vitest';
import { useDragSelect } from '@/components/chat/useDragSelect';
import { useLannerStore } from '@/store/useLannerStore';

const ROW = 50;
let rows = ['m1', 'm2', 'm3', 'm4', 'm5'];

function List() {
  const ref = useRef<HTMLDivElement>(null);
  const between = (a: number, b: number) => {
    const [from, to] = [Math.floor(Math.min(a, b) / ROW), Math.floor(Math.max(a, b) / ROW)];
    return rows.slice(Math.max(0, from), to + 1);
  };
  const down = useDragSelect(ref, between, { top: 0, bottom: 0 }, (id) => rows.indexOf(id) * ROW);
  return <div ref={ref} data-testid="list" onPointerDown={down} />;
}

it('older messages that load above leave the chosen ones chosen', () => {
  useLannerStore.setState({ selected: null });
  render(<List />);
  const list = screen.getByTestId('list');
  Object.defineProperty(list, 'clientWidth', { value: 500 });
  Object.defineProperty(list, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, bottom: 1000, right: 500 }) });
  const move = (clientY: number) => act(() => void fireEvent(window, new MouseEvent('pointermove', { clientX: 10, clientY, buttons: 1 })));
  fireEvent(list, new MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 225, button: 0, buttons: 1 }));
  move(125);
  expect([...useLannerStore.getState().selected!].sort()).toEqual(['m3', 'm4', 'm5']);
  // Ten older ones come in above, and the list moves along with them
  rows = [...Array.from({ length: 10 }, (_, i) => `old${i}`), ...rows];
  list.scrollTop = 10 * ROW;
  move(126);
  expect([...useLannerStore.getState().selected!].sort()).toEqual(['m3', 'm4', 'm5']);
  fireEvent(window, new MouseEvent('pointerup'));
  useLannerStore.setState({ selected: null });
});
