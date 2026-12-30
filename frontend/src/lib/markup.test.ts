import { describe, expect, it } from 'vitest';
import { firstLink, markPieces, mentionPlace, parseBlocks, parseInline, withoutMarks } from '@/lib/markup';

const t = (text: string) => ({ kind: 'text', text });

describe('WhatsApp marks', () => {
  it('reads bold, italic, struck and code, also inside each other', () => {
    expect(parseInline('a *b _c_* ~d~ `e*f*`')).toEqual([
      t('a '), { kind: 'bold', inside: [t('b '), { kind: 'italic', inside: [t('c')] }] }, t(' '),
      { kind: 'struck', inside: [t('d')] }, t(' '), { kind: 'code', text: 'e*f*' },
    ]);
    expect(parseInline('*مهم جدا*')).toEqual([{ kind: 'bold', inside: [t('مهم جدا')] }]);
    expect(parseInline(`*hi ${mentionPlace(1)}*`)).toEqual([{ kind: 'bold', inside: [t('hi '), { kind: 'mention', at: 1 }] }]);
  });
  it('leaves alone what isn’t one', () => {
    for (const text of ['2*3*4', 'snake_case_name', '* not bold*', '*open', '**', 'a ~ b ~ c', '*two\nlines*']) {
      expect(parseInline(text)).toEqual([t(text)]);
    }
    expect(parseInline('https://a.b/c_d_e *x*')[0]).toEqual({ kind: 'link', text: 'https://a.b/c_d_e' });
  });
  it('reads lists, quotes and code over several lines', () => {
    expect(parseBlocks('Buy:\n* milk\n- *tea*\n2. sugar\n> said\n\nend').map((b) => b.kind)).toEqual(
      ['plain', 'bullet', 'bullet', 'number', 'quote', 'plain'],
    );
    expect(parseBlocks('x\n\ny')).toEqual([{ kind: 'plain', inside: [t('x\n\ny')] }]);
    expect(parseBlocks('```a\n- b```')).toEqual([{ kind: 'plain', inside: [{ kind: 'code', text: 'a\n- b' }] }]);
  });
  it('shows them while they are written, and never changes the text', () => {
    expect(markPieces('a *b _c_*').map((p) => [p.text, p.looks.join()])).toEqual([
      ['a ', ''], ['*', 'mark'], ['b ', 'bold'], ['_', 'bold,mark'], ['c', 'bold,italic'], ['_', 'bold,mark'], ['*', 'mark'],
    ]);
    expect(markPieces('> so').map((p) => [p.text, p.looks.join()])).toEqual([['> ', 'mark'], ['so', 'quote']]);
    for (const text of ['', '\n\n', ' x\n', '2*3*4', '*open', '```a\n- *b*```\n1. x', '> *مهم* 😀 `x`\n\n- ~d~\n', '**a**', '10×~x~ https://a.b/c_d_e', '```', '`a']) {
      expect(markPieces(text).map((p) => p.text).join('')).toBe(text);
    }
  });
  it('drops them for the chat list', () => {
    expect(withoutMarks('*Hello* _you_ `x`')).toBe('Hello you x');
    expect(withoutMarks('2*3 = 6')).toBe('2*3 = 6');
  });
});

it('finds the address that gets a preview', () => {
  expect(firstLink('look: https://example.com/a?b=1, and https://example.org')).toBe('https://example.com/a?b=1');
  expect(firstLink('*https://example.com/x*')).toBe('https://example.com/x');
  expect(firstLink('شوف https://example.com/فيديو.')).toBe('https://example.com/فيديو');
  for (const none of ['', 'example.com', '`https://example.com`', 'https://']) expect(firstLink(none)).toBeNull();
});

it('leaves the end of the sentence out of an address', () => {
  for (const end of ['.', ',', '؟', '،', '?!'])
    expect(parseInline(`https://example.com/a${end} ok`)).toEqual([
      { kind: 'link', text: 'https://example.com/a' },
      { kind: 'text', text: `${end} ok` },
    ]);
});

it('keeps a phone number in one piece, so that Arabic around it does not turn it round', () => {
  expect(parseInline('كلمني على +20 100 123 4567 بكرة')[1]).toEqual({ kind: 'size', text: '+20 100 123 4567' });
  expect(parseInline('01001234567')).toEqual([{ kind: 'size', text: '01001234567' }]);
  for (const none of ['2026-12-31', '1 000 000 000', 'a0123456789', '10-12-2026']) expect(parseInline(none).every((p) => p.kind === 'text')).toBe(true);
});

it('is not slow on a link with thousands of dots', () => {
  const from = performance.now();
  parseInline(`https://a${'.'.repeat(60_000)}a`);
  expect(performance.now() - from).toBeLessThan(500);
});
