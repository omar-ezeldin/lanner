import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { Notices } from './components/notice/Notices';
import { loadEmojiFont } from './lib/emojiFont';
import './index.css';

// The window is see-through: only the cards are there
document.documentElement.style.background = document.body.style.background = 'transparent';
void loadEmojiFont();

createRoot(document.getElementById('root')!).render(
  <MotionConfig reducedMotion="user">
    <Notices />
  </MotionConfig>,
);
