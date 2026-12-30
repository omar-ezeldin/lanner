import { describe, expect, it } from 'vitest';
import { containsArabic, detectTextDirection, getBidiProps } from './bidi';

describe('bidi detection utilities', () => {
  describe('detectTextDirection', () => {
    it('detects pure Arabic as rtl and pure English as ltr', () => {
      expect(detectTextDirection('مرحباً بكم في لأنر')).toBe('rtl');
      expect(detectTextDirection('Hello from Lanner')).toBe('ltr');
    });

    it('detects direction from the first strong character in mixed text', () => {
      expect(detectTextDirection('أهلاً Omar, ready to ship?')).toBe('rtl');
      expect(detectTextDirection('Hey عمر، أخبارك إيه؟')).toBe('ltr');
    });

    it('skips leading whitespace, URLs, mentions, numbers, emoji, and punctuation', () => {
      expect(detectTextDirection('   https://lanner.app/docs أهلاً يا شباب')).toBe('rtl');
      expect(detectTextDirection('www.example.com مرحباً')).toBe('rtl');
      expect(detectTextDirection('@akram أخبارك إيه؟')).toBe('rtl');
      expect(detectTextDirection('@akram https://lanner.app 42 — تمام جداً!')).toBe('rtl');
      expect(detectTextDirection('👋 @akram أخبارك إيه؟')).toBe('rtl');
      expect(detectTextDirection('🔗 https://lanner.app أهلاً')).toBe('rtl');
      expect(detectTextDirection('(@akram) مرحباً')).toBe('rtl');
      expect(detectTextDirection('• 1. https://lanner.app (@akram) — تمام')).toBe('rtl');
      expect(detectTextDirection('(https://lanner.app)مرحباً')).toBe('rtl');
      expect(detectTextDirection('👋 @akram Hello there')).toBe('ltr');
      expect(detectTextDirection('🎉🔥 100% مبروك!')).toBe('rtl');
      expect(detectTextDirection('🎉🔥 100% shipped!')).toBe('ltr');
      expect(detectTextDirection('«غدا الجمعة فين؟»')).toBe('rtl');
      expect(detectTextDirection('(Warm Obsidian)')).toBe('ltr');
      expect(detectTextDirection('#لأنر')).toBe('rtl');
      expect(detectTextDirection('١٢٣ Hello world')).toBe('ltr');
      expect(detectTextDirection('123 السلام عليكم')).toBe('rtl');
    });

    it('supports other RTL and LTR Unicode scripts including Hebrew Presentation Forms and Arabic Math Symbols', () => {
      expect(detectTextDirection('שלום עולם')).toBe('rtl');
      expect(detectTextDirection('\uFB2A\u05DC\u05D5\u05DD')).toBe('rtl');
      expect(detectTextDirection('\u{1EE00} + \u{1EE01}')).toBe('rtl');
      expect(containsArabic('\u{1EE00}')).toBe(true);
      expect(getBidiProps('\uFB2A\u05DC\u05D5\u05DD')).toEqual({ dir: 'rtl' });
      expect(getBidiProps('\u{1EE00} + \u{1EE01}')).toEqual({ dir: 'rtl', lang: 'ar' });
      expect(detectTextDirection('Привет мир')).toBe('ltr');
      expect(detectTextDirection('Γειά σου κόσμε')).toBe('ltr');
      expect(detectTextDirection('Café résumé')).toBe('ltr');
    });

    it('falls back to ltr for empty, whitespace, numeric, symbol, or URL-only strings', () => {
      expect(detectTextDirection('')).toBe('ltr');
      expect(detectTextDirection('   \n\t  ')).toBe('ltr');
      expect(detectTextDirection('+20 100 000 0000')).toBe('ltr');
      expect(detectTextDirection('🚀🔥✨')).toBe('ltr');
      expect(detectTextDirection('https://lanner.app')).toBe('ltr');
      expect(detectTextDirection('@akram')).toBe('ltr');
    });
  });

  describe('containsArabic', () => {
    it('identifies presence of Arabic characters accurately', () => {
      expect(containsArabic('مرحباً')).toBe(true);
      expect(containsArabic('Check العائلة group')).toBe(true);
      expect(containsArabic('Warm Obsidian')).toBe(false);
      expect(containsArabic('שלום')).toBe(false);
      expect(containsArabic('')).toBe(false);
    });
  });

  describe('getBidiProps', () => {
    it('returns dir="rtl" and lang="ar" for Arabic RTL strings', () => {
      expect(getBidiProps('صباح الخير يا عمر')).toEqual({ dir: 'rtl', lang: 'ar' });
      expect(getBidiProps('@akram نعمل deploy دلوقتي')).toEqual({ dir: 'rtl', lang: 'ar' });
    });

    it('goes by what follows the people a message calls', () => {
      const named = [{ name: 'Omar' }, { name: 'Omar Ali' }];
      expect(getBidiProps('@Omar Ali تمام', named)).toEqual({ dir: 'rtl', lang: 'ar' });
      expect(getBidiProps('@أحمد فؤاد thanks', [{ name: 'أحمد فؤاد' }])).toEqual({ dir: 'ltr' });
      expect(getBidiProps('hi @Omar Ali تمام', named)).toEqual({ dir: 'ltr' });
    });

    it('returns dir="rtl" without lang="ar" for non-Arabic RTL scripts', () => {
      expect(getBidiProps('שלום עולם')).toEqual({ dir: 'rtl' });
    });

    it('returns dir="ltr" without lang for LTR strings', () => {
      expect(getBidiProps('Ship v0.2.0-canary.4')).toEqual({ dir: 'ltr' });
      expect(getBidiProps('Check العائلة poll')).toEqual({ dir: 'ltr' });
    });
  });
});
