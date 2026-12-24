/** What a click in a viewer is meant for. Everything else is beside it. */
const THINGS = 'img, video, canvas, button, a, figcaption p, input, [role="slider"], [role="group"], [data-page], [data-video]';

/** Runs `close` for a click beside the photo, the video or the pages. Menus lie elsewhere in the page and don't count. */
export const clickBeside = (close: () => void) => (e: React.MouseEvent<HTMLElement>) => {
  const at = e.target as HTMLElement;
  if (e.currentTarget.contains(at) && !at.closest(THINGS)) close();
};
