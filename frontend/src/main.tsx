import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { loadEmojiFont } from './lib/emojiFont';
import { freeTextSides } from './lib/textSide';
import './index.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root not found');
}

void loadEmojiFont();
freeTextSides();

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
