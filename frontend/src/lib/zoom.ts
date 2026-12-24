/** How a photo lies in its room: `by` times its size, moved by x and y from where it is when whole. */
export interface Zoom {
  by: number;
  x: number;
  y: number;
}
export const WHOLE: Zoom = { by: 1, x: 0, y: 0 };
export const CLOSEST = 6;

/** The photo when whole, and the room around it. Its middle needn't be the room's. */
export interface Places {
  photo: { left: number; top: number; width: number; height: number };
  room: { left: number; top: number; width: number; height: number };
}

/**
 * One direction. Larger than the room, its edges stop at the room's edges;
 * smaller, it goes to the middle of the room in step with its size, so it never jumps.
 */
function held(at: number, by: number, size: number, middle: number, room: number): number {
  const off = room / 2 - middle;
  const over = size * by - room;
  if (over >= 0) return Math.max(off - over / 2, Math.min(off + over / 2, at));
  const fills = room / size;
  return fills > 1 ? (off * (by - 1)) / (fills - 1) : 0;
}

export function within({ by, x, y }: Zoom, { photo, room }: Places): Zoom {
  if (by <= 1) return WHOLE;
  return {
    by,
    x: held(x, by, photo.width, photo.left - room.left + photo.width / 2, room.width),
    y: held(y, by, photo.height, photo.top - room.top + photo.height / 2, room.height),
  };
}

/** Closer or further, and what is under the pointer stays there. */
export function zoomAt(z: Zoom, to: number, at: { x: number; y: number } | null, places: Places): Zoom {
  const by = Math.min(CLOSEST, Math.max(1, to));
  const { photo } = places;
  const px = at ? at.x - photo.left - photo.width / 2 : 0;
  const py = at ? at.y - photo.top - photo.height / 2 : 0;
  return within({ by, x: px - ((px - z.x) * by) / z.by, y: py - ((py - z.y) * by) / z.by }, places);
}
