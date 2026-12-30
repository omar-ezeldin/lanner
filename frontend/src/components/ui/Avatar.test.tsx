import { fireEvent, render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Avatar } from './Avatar';

it('shows the same picture in both places, whichever loaded first', () => {
  const { container } = render(
    <>
      <Avatar name="Anna" url="/avatars/twice.svg" />
      <Avatar name="Anna" url="/avatars/twice.svg" />
    </>,
  );
  const [one, two] = [...container.querySelectorAll('img')];
  fireEvent.load(one!);
  fireEvent.load(two!);
  for (const img of [one!, two!]) expect(img.className).not.toMatch(/opacity-0/);
  for (const img of [one!, two!]) expect(img.style.opacity).not.toBe('0');
});
