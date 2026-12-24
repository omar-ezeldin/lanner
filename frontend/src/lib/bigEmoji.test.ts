import { expect, it } from 'vitest';
import { isFewEmoji } from './bigEmoji';

it('one to three emoji are large, with or without spaces', () => {
  for (const text of ['😂', '😂😂😂', '😂 😂 😂', '👍🏽', '❤️', '👨‍👩‍👧‍👦👩🏽‍💻', '🇪🇬', '🇪🇬🇪🇬 🎉', '1️⃣', '🏴󠁧󠁢󠁥󠁮󠁧󠁿']) expect(isFewEmoji(text), text).toBe(true);
});
it('more of them, or words, are not', () => {
  for (const text of ['😂😂😂😂', '😂'.repeat(99), '😂 '.repeat(99), '🇪🇬🇪🇬🇪🇬🇪🇬', '😂 haha', '123', '', '😂1']) expect(isFewEmoji(text), text).toBe(false);
});
