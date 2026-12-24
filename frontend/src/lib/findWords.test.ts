import { describe, expect, it } from 'vitest';
import { findWords } from './findWords';

const found = (text: string, query: string) => findWords(text, query).map(([a, b]) => text.slice(a, b));

describe('findWords', () => {
  it('marks every word, wherever it stands', () => {
    expect(found('The Report is due, send the report', 'report the')).toEqual(['The', 'Report', 'the', 'report']);
  });
  it('knows the Arabic spellings', () => {
    expect(found('الساعة خمسة', 'الساعه')).toEqual(['الساعة']);
    expect(found('أحمد وإبراهيم', 'احمد')).toEqual(['أحمد']);
    expect(found('على', 'علي')).toEqual(['على']);
  });
  it('keeps the vowel signs with their letters', () => {
    expect(found('هذا كِتَابٌ جديد', 'كتاب')).toEqual(['كِتَابٌ']);
    expect(found('مـــرحبا بك', 'مرحبا')).toEqual(['مـــرحبا']);
  });
  it('marks the beginnings of words before their middles', () => {
    expect(found('artist, part, art', 'art')).toEqual(['art', 'art']);
    expect(found('part', 'art')).toEqual(['art']);
  });
  it('is not moved by emoji and accents', () => {
    expect(found('🎉🎉 Café today', 'cafe')).toEqual(['Café']);
  });
  it('finds nothing for nothing', () => {
    expect(found('abc', '  ')).toEqual([]);
    expect(found('', 'a')).toEqual([]);
  });
});
