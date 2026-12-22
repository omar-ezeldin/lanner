/** How far the tail reaches out of the bubble. */
export const TAIL = 8;
const RADIUS = 10;

/** The tail's outline, from the top edge round its tip and back to the bubble's side. */
const TIP: Array<[number, number]> = [[6.2, 0], [7, 0.25], [7.6, 0.9], [7.75, 1.8], [7.4, 2.8], [0, 11.4]];

interface Shape {
  /** The side its tail is on, when the photo is what the tail grows out of. */
  tail?: 'left' | 'right';
  /** Nothing above it in the bubble, and nothing below. */
  top: boolean;
  bottom: boolean;
}

/**
 * Cuts a photo to the shape of its bubble, tail included, so no frame is left
 * round it. The photo lies `TAIL` further out on the side of the tail.
 */
export function photoShape({ tail, top, bottom }: Shape): string {
  const left = (n: number) => `${(n + (tail === 'left' ? TAIL : 0)).toFixed(2)}px`;
  const right = (n: number) => `calc(100% - ${(n + (tail === 'right' ? TAIL : 0)).toFixed(2)}px)`;
  const down = (n: number) => `${n.toFixed(2)}px`;
  const up = (n: number) => `calc(100% - ${n.toFixed(2)}px)`;
  type Side = (n: number) => string;
  // A quarter circle, from the upright side to the level one
  const corner = (x: Side, y: Side, round: boolean) =>
    round
      ? Array.from({ length: 9 }, (_, i) => {
          const a = (i / 8) * (Math.PI / 2);
          return `${x(RADIUS * (1 - Math.cos(a)))} ${y(RADIUS * (1 - Math.sin(a)))}`;
        })
      : [`${x(0)} ${y(0)}`];
  const tip = (x: Side) => TIP.map(([out, y]) => `${x(-out)} ${down(y)}`);
  const points = [
    ...(tail === 'left' ? tip(left).reverse() : corner(left, down, top)),
    ...(tail === 'right' ? tip(right) : corner(right, down, top).reverse()),
    ...corner(right, up, bottom),
    ...corner(left, up, bottom).reverse(),
  ];
  return `polygon(${points.join(', ')})`;
}
