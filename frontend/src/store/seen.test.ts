import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chatOf, initStore, resetStore, useLannerStore, voicePlace } from '@/store/useLannerStore';
import { MockEngine } from '@/transport/mockEngine';
import { answerFromNotice } from '@/transport/notice';
import type { MessageRecord, TransportEvent } from '@/transport';

const CHAT = 'chat-youssef';
const OTHER = 'chat-ziad';
const shown = () => useLannerStore.getState().messagesByChat[CHAT]!;
const settle = () => new Promise((r) => setTimeout(r, 5));

describe('what somebody has seen, and what goes out', () => {
  let engine: MockEngine;
  let tell: (event: Partial<TransportEvent>) => void;

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetStore();
    engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engine);
    await useLannerStore.getState().selectChat(CHAT);
    const accountId = useLannerStore.getState().activeAccountId!;
    tell = (event) => (engine as unknown as { emit: (e: unknown) => void }).emit({ accountId, ...event });
  });

  it('a message is read only when its chat can be seen', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const read = vi.spyOn(engine, 'markRead');
    const old = shown().find((m) => !m.fromMe)!;
    const comes = (id: string) =>
      tell({ type: 'message.created', chatId: CHAT, message: { ...old, id, createdAt: new Date().toISOString() } });
    useLannerStore.setState({ chatCovered: true });
    comes('under');
    await settle();
    expect(read).not.toHaveBeenCalled();
    useLannerStore.setState({ chatCovered: false });
    comes('seen');
    await settle();
    expect(read).toHaveBeenCalled();
  });

  it('online follows what WhatsApp tells, and ends with the connection', () => {
    const now = () => useLannerStore.getState().chats.find((c) => c.id === CHAT)!;
    tell({ type: 'typing.changed', chatId: CHAT, participantId: CHAT, state: 'online' });
    expect(now().presence).toBe('online');
    tell({ type: 'typing.changed', chatId: CHAT, participantId: CHAT, state: 'offline', lastSeenAt: '2026-12-31T10:00:00Z' });
    expect(now()).toMatchObject({ presence: 'offline', lastSeenAt: '2026-12-31T10:00:00Z' });
    tell({ type: 'typing.changed', chatId: CHAT, participantId: 'somebody', state: 'online' });
    expect(now().presence).toBe('offline');
    tell({ type: 'typing.changed', chatId: CHAT, participantId: CHAT, state: 'online' });
    tell({ type: 'account.connection', state: 'reconnecting' });
    expect(now().presence).toBe('offline');
    // Open, and not in the list: in the archive
    useLannerStore.setState((s) => ({ chatDetailsById: { [CHAT]: { ...now(), ...s.chatDetailsById[CHAT] } as never }, chats: s.chats.filter((c) => c.id !== CHAT) }));
    const open = () => chatOf(useLannerStore.getState(), CHAT)!.presence;
    tell({ type: 'typing.changed', chatId: CHAT, participantId: CHAT, state: 'online' });
    expect(open()).toBe('online');
    tell({ type: 'account.connection', state: 'reconnecting' });
    expect(open()).toBe('offline');
  });

  it('the line of a sound nobody knows the length of stands still', () => {
    const note = { ...shown()[0]!, voiceNote: { durationMs: 0, waveform: [] } } as unknown as MessageRecord;
    useLannerStore.setState((s) => ({ voicePlayback: { ...s.voicePlayback, note, activeMessageId: note.id, isPlaying: true, progress: 0, since: performance.now() - 5000 } }));
    expect(voicePlace(useLannerStore.getState().voicePlayback)).toBe(0);
    useLannerStore.getState().voiceGoesOn(3000);
    expect(voicePlace(useLannerStore.getState().voicePlayback)).toBe(0);
  });

  it('a pressed notification comes over an open channel', async () => {
    useLannerStore.getState().setOpenChannel('channel-kitchen');
    tell({ type: 'chat.open', chatId: OTHER });
    await settle();
    expect(useLannerStore.getState()).toMatchObject({ openChannel: null, activeChatId: OTHER, chatCalled: 1 });
  });

  it('an answer from a notification leaves the draft alone', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    await answerFromNotice({ accountId: 'a', chatId: CHAT }, 'yes');
    expect(JSON.parse(String(fetched.mock.calls[0]![1]!.body))).toMatchObject({ body: 'yes', keepDraft: true });
  });

  it('passes on whom a message names, so that no saved name goes out', async () => {
    const out = vi.spyOn(engine, 'sendMessage');
    const mentions = [{ id: '15550000002@s.whatsapp.net', name: 'Anna Private' }];
    const message: MessageRecord = { ...shown()[0]!, kind: 'text', body: 'ask @Anna Private', mentions: [...mentions, { id: 'all', name: 'all' }] };
    await useLannerStore.getState().forwardMessages([message], [{ id: OTHER, title: OTHER }]);
    expect(out.mock.calls[0]![0].mentions).toEqual(mentions);
  });

  it('what was cleared on the phone goes, though something newer stays', async () => {
    const one = shown()[0]!;
    const all = Array.from({ length: 51 }, (_, n) => ({ ...one, id: `n${n}`, createdAt: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString() }));
    useLannerStore.setState((s) => ({
      messagesByChat: { ...s.messagesByChat, [CHAT]: all },
      olderByChat: { ...s.olderByChat, [CHAT]: undefined },
    }));
    vi.spyOn(engine, 'listMessages').mockResolvedValue({ items: [all[50]!], prevCursor: undefined });
    tell({ type: 'chats.changed' });
    await vi.waitFor(() => expect(shown().map((m) => m.id)).toEqual(['n50']), { timeout: 3000 });
  });

  it('says so when a mute did not work', async () => {
    vi.spyOn(engine, 'toggleMute').mockRejectedValue(new Error('offline'));
    await useLannerStore.getState().toggleMute(CHAT);
    expect(useLannerStore.getState().notice?.text).toContain('didn’t work');
  });

  it('a search looks through every chat, whatever filter is on', async () => {
    const all = useLannerStore.getState().chats.length;
    await useLannerStore.getState().setChatFilter('unread');
    expect(useLannerStore.getState().chats.length).toBeLessThan(all);
    const every = await useLannerStore.getState().listEveryChat();
    expect(every.length).toBeGreaterThan(all);
    expect(every.some((c) => c.isArchived)).toBe(true);
  });
});
