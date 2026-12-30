import { describe, expect, it } from 'vitest';
import { firstName, getInitials, normalizeSearchText } from './format';

describe('format helpers', () => {
  describe('getInitials', () => {
    it('returns a single standalone letter for single-word Arabic names', () => {
      expect(getInitials('ماما')).toBe('م');
      expect(getInitials('بابا')).toBe('ب');
      expect(getInitials('سلمى')).toBe('س');
      expect(getInitials('  أحمد  ')).toBe('أ');
    });

    it('returns a single standalone letter for multi-word Arabic names', () => {
      expect(getInitials('أحمد علي')).toBe('أ');
      expect(getInitials('فريق التصميم')).toBe('ف');
      expect(getInitials('ـسَلمى محمد')).toBe('س');
    });

    it('returns 2 uppercase initials for Latin single- and multi-word names', () => {
      expect(getInitials('Lanner')).toBe('LA');
      expect([getInitials('~Omar Ali'), getInitials('~أحمد'), getInitials('~')]).toEqual(['OA', 'أ', '~']);
      expect(getInitials('Akram Sherif')).toBe('AS');
      expect(getInitials('omar ezeldin')).toBe('OE');
      expect(getInitials('A')).toBe('A');
    });

    it('returns ? for empty or whitespace-only input', () => {
      expect(getInitials('')).toBe('?');
      expect(getInitials('   ')).toBe('?');
    });
  });

  describe('normalizeSearchText', () => {
    it('lowercases Latin text and preserves internal whitespace', () => {
      expect(normalizeSearchText('Lanner Release Ops')).toBe('lanner release ops');
    });

    it('strips Arabic diacritics/harakat and tatweel', () => {
      expect(normalizeSearchText('مَرْحَباً بِكُمْ')).toBe('مرحبا بكم');
      expect(normalizeSearchText('لأنّــــر')).toBe('لانر');
      expect(normalizeSearchText('كِتَٰب')).toBe('كتب');
    });

    it('normalizes Alef variants, Alef Maqsura, and Teh Marbuta', () => {
      expect(normalizeSearchText('أحمد إبراهيم آمال ٱسم')).toBe('احمد ابراهيم امال اسم');
      expect(normalizeSearchText('سلمى')).toBe('سلمي');
      expect(normalizeSearchText('الجمعة')).toBe('الجمعه');
      expect(normalizeSearchText('مَدرَسَةً أُخرى')).toBe('مدرسه اخري');
    });
  });
});

it('calls nobody by half a name', () => {
  expect(['Omar Ali', 'عبد الرحمن علي', 'أبو أحمد', 'Dr. Khaled', 'سلمى', ''].map(firstName)).toEqual(['Omar', 'عبد الرحمن', 'أبو أحمد', 'Dr. Khaled', 'سلمى', '']);
});
