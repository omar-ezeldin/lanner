import { describe, expect, it } from 'vitest';
import emoji from '@/data/emoji.json';
import { canMentionAll, findEmoji, findPeople, mentionsIn, splitMentions, typedAt, type EmojiList } from '@/lib/suggest';

const person = (id: string, displayName: string, role?: 'admin') => ({ id, displayName, avatarColor: '#000', role });
const people = [person('me', 'Karim Adel'), person('1', 'José Nabil'), person('2', 'أحمد فؤاد'), person('3', 'Sara Nabil')];
const at = (text: string) => typedAt(text, text.length);
const names = (q: string, recent?: string[]) => findPeople(people, q, recent).map((m) => m.name);

describe('suggestions while typing', () => {
  it('knows a mention and an emoji from an address and a time', () => {
    expect(at('hi @jo')).toEqual({ kind: 'mention', start: 3, query: 'jo' });
    expect(at('شكرا @أح')).toMatchObject({ kind: 'mention', query: 'أح' });
    expect(at(':')).toEqual({ kind: 'emoji', start: 0, query: '' });
    expect(at('ok :')).toMatchObject({ query: '' });
    expect(at('ok :smi')).toEqual({ kind: 'emoji', start: 3, query: 'smi' });
    for (const text of ['me@example', 'at 10:30', 'https://a', 'note: this', 'fdf:', 'fdf:lol', 'كده:', 'a:bcd', '@a\nb']) expect(at(text)).toBeNull();
    expect(typedAt('@sa and more', 3)).toMatchObject({ query: 'sa' });
  });

  it('finds and names people who are not saved without their ~', () => {
    const some = [person('1', '~Omar Ali'), person('2', '~أحمد')];
    expect(findPeople(some, 'om')).toEqual([{ id: '1', name: 'Omar Ali' }]);
    expect(mentionsIn('ask @Omar Ali and @أحمد', some).map((m) => m.id)).toEqual(['1', '2']);
  });

  it('finds people without accents or case, in Arabic too', () => {
    expect(names('jose')).toEqual(['José Nabil']);
    expect(names('احمد')).toEqual(['أحمد فؤاد']);
    expect(names('nab')).toEqual(['José Nabil', 'Sara Nabil']);
    expect(names('', ['3'])).toEqual(['Sara Nabil', 'José Nabil', 'أحمد فؤاد', 'all']);
    expect(names('every')).toEqual(['all']);
    expect(names('karim')).toEqual([]);
    expect(names('Sara Nabil are you')).toEqual([]);
  });

  it('lets only admins mention everyone in a big group', () => {
    const many = Array.from({ length: 40 }, (_, i) => person(`p${i}`, `P ${i}`));
    expect(canMentionAll([person('me', 'Me'), ...many])).toBe(false);
    expect(canMentionAll([person('me', 'Me', 'admin'), ...many])).toBe(true);
  });

  it('reads the mentions out of a finished text', () => {
    expect(mentionsIn('@Sara Nabil and @أحمد فؤاد, not a@Sara Nabil', people).map((m) => m.id)).toEqual(['3', '2']);
    expect(mentionsIn('@allow @all', people).map((m) => m.id)).toEqual(['all']);
    expect(mentionsIn('@Sara Nabil', people, [{ id: 'other', name: 'Sara Nabil' }]).map((m) => m.id)).toEqual(['other']);
    expect(mentionsIn('و@أحمد فؤاد', people).map((m) => m.id)).toEqual(['2']);
    expect(mentionsIn('سو@أحمد فؤاد', people)).toEqual([]);
    expect(splitMentions('hi @Sara Nabil!', [{ id: '3', name: 'Sara Nabil' }])).toEqual(['hi ', { id: '3', name: 'Sara Nabil' }, '!']);
  });

  it('finds emoji by name, by word and by what people write', () => {
    const list = emoji as unknown as EmojiList;
    const first = (q: string, recent?: string[]) => findEmoji(list, q, recent)[0]?.emoji;
    expect(first('lol')).toBe('😂');
    expect(first('pizza')).toBe('🍕');
    expect(findEmoji(list, 'hea')[0]?.name).toBe('heart');
    expect(first('+1')).toBe('👍');
    expect(first('smi', ['😸'])).toBe('😸');
    expect(findEmoji(list, 'zzzz')).toEqual([]);
    expect(findEmoji(list, '')).toHaveLength(8);
    expect(findEmoji(list, '', ['🍕'])[0]).toMatchObject({ emoji: '🍕', name: 'pizza' });
  });
});
