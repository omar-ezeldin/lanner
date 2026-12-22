import { describe, expect, it } from 'vitest';
import { inviteCode, notAddedText, rightsIn } from '@/lib/groups';
import type { ChatDetails } from '@/transport';

describe('groups', () => {
  it('finds the code in a link, and only there', () => {
    const code = 'AbCdEfGhIjKlMnOpQrStUv';
    for (const link of [`https://chat.whatsapp.com/${code}`, ` chat.whatsapp.com/${code}?mode=ac_t `, `http://www.chat.whatsapp.com/invite/${code}/`]) expect(inviteCode(link)).toBe(code);
    for (const text of ['', code, 'https://chat.whatsapp.com/', `https://chat.whatsapp.com.evil.example/${code}`, `see https://chat.whatsapp.com/${code}`]) expect(inviteCode(text)).toBeNull();
  });

  it('knows what you may do', () => {
    const chat = (role: 'admin' | 'member', more = {}) => ({ isGroup: true, participants: [{ id: 'me', role }], ...more }) as unknown as ChatDetails;
    expect(rightsIn(chat('member'))).toEqual({ admin: false, edit: true, add: true });
    expect(rightsIn(chat('member', { rules: { adminsEdit: true, adminsAdd: true } }))).toEqual({ admin: false, edit: false, add: false });
    expect(rightsIn(chat('admin', { rules: { adminsEdit: true } }))).toEqual({ admin: true, edit: true, add: true });
    expect(rightsIn(chat('admin', { hasLeft: true }))).toEqual({ admin: false, edit: false, add: false });
    expect(rightsIn(undefined)).toEqual({ admin: false, edit: false, add: false });
  });

  it('names who couldn’t be added', () => {
    expect(notAddedText(['Sara', 'Ali'])).toMatch(/^Sara and Ali couldn/);
    expect(notAddedText(['a', 'b', 'c'])).toMatch(/^3 people/);
  });
});
