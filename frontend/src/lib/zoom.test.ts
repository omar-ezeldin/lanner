import { describe, expect, it } from 'vitest';
import { WHOLE, within, zoomAt, type Places } from './zoom';

const places: Places = { photo: { left: 300, top: 60, width: 400, height: 600 }, room: { left: 0, top: 60, width: 1000, height: 680 } };
/** Which part of the photo is at this place of the window. */
const partAt = (z: { by: number; x: number; y: number }, x: number, y: number) => {
  const { photo: p } = places;
  return [(x - p.left - p.width / 2 - z.x) / z.by, (y - p.top - p.height / 2 - z.y) / z.by].map((n) => Math.round(n * 100) / 100);
};

describe('zoom', () => {
  it('keeps what is under the pointer', () => {
    const near = zoomAt(WHOLE, 4, { x: 450, y: 300 }, places);
    expect(partAt(near, 450, 300)).toEqual(partAt(WHOLE, 450, 300));
    const nearer = zoomAt(near, 5, { x: 520, y: 400 }, places);
    expect(partAt(nearer, 520, 400)).toEqual(partAt(near, 520, 400));
  });
  it('stops at the edges of the room', () => {
    const z = within({ by: 4, x: 9999, y: -9999 }, places);
    const { photo: p, room } = places;
    expect(p.left + p.width / 2 + z.x - (p.width * 4) / 2).toBeCloseTo(room.left);
    expect(p.top + p.height / 2 + z.y + (p.height * 4) / 2).toBeCloseTo(room.top + room.height);
  });
  it('is whole again at 1, and never more than 6', () => {
    expect(zoomAt({ by: 3, x: 50, y: 50 }, 0.5, { x: 0, y: 0 }, places)).toEqual(WHOLE);
    expect(zoomAt(WHOLE, 99, null, places).by).toBe(6);
  });
  it('makes no jump where the photo begins to fill the room', () => {
    const at = 680 / 600;
    const [a, b] = [within({ by: at - 0.0001, x: 0, y: 0 }, places), within({ by: at + 0.0001, x: 0, y: 0 }, places)];
    expect(Math.abs(a.y - b.y)).toBeLessThan(0.2);
  });
});
