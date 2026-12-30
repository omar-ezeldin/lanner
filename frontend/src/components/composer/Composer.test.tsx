import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initStore, resetStore, useLannerStore } from '@/store/useLannerStore';
import { MockEngine } from '@/transport/mockEngine';
import type { MessageRecord } from '@/transport';
import type { Recorder } from '@/lib/recorder';
import { Composer } from './Composer';

const recorder = {
  time: () => 1000, live: () => true, levels: [0.5], pause: vi.fn(), letGo: () => Promise.resolve(true), resume: () => Promise.resolve(),
  sound: () => Promise.resolve([]), cancel: vi.fn(), stop: () => Promise.resolve({ url: 'blob:v', mimeType: 'audio/ogg', durationMs: 1000, waveform: [1] }),
} as unknown as Recorder;
vi.mock('@/lib/recorder', async (real) => ({ ...(await real<object>()), startRecording: () => Promise.resolve(recorder) }));

const A = 'chat-youssef';
const s = () => useLannerStore.getState();
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

/** As in the app: the box belongs to the open chat. */
function Box() {
  const id = useLannerStore((st) => st.activeChatId);
  return id ? <Composer chatId={id} onHeightChange={() => {}} onShowMessage={() => {}} /> : null;
}
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox');
const enter = () => fireEvent.keyDown(box(), { key: 'Enter' });
const paste = (n: number) =>
  fireEvent.paste(box(), { clipboardData: { files: Array.from({ length: n }, (_, i) => new File(['x'], `f${i}.zip`, { type: 'application/zip' })), getData: () => '', items: [], types: ['Files'] } });

describe('the message box', () => {
  let engine: MockEngine;
  let mine: MessageRecord;
  let B: string;
  let C: string;
  beforeEach(async () => {
    resetStore();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engine);
    await s().selectChat(A);
    mine = s().messagesByChat[A]!.find((m) => m.fromMe && m.kind === 'text' && !m.deleted)!;
    [B, C] = s().chats.filter((c) => c.id !== A && !c.isGroup).map((c) => c.id) as [string, string];
    render(<Box />);
    await settle();
  });

  it('keeps a waiting file when Edit is chosen, and changes nothing', async () => {
    const edit = vi.spyOn(engine, 'editMessage');
    const send = vi.spyOn(engine, 'sendMessage');
    paste(1);
    await settle();
    act(() => s().setComposerMode('edit', mine));
    await settle();
    expect(s().composer.mode).toBe('idle');
    expect(s().notice?.text).toMatch(/first, then edit/);
    enter();
    await settle();
    expect(edit).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
  });

  it('says how many files were left out', async () => {
    const send = vi.spyOn(engine, 'sendMessage');
    paste(8);
    await settle();
    paste(5);
    await settle();
    expect(s().notice?.text).toBe('10 files at once: 3 were left out');
    enter();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(10));
  });

  it('sends words while a file is still being handed over, and nothing twice', async () => {
    const real = engine.sendMessage.bind(engine);
    const sent: string[] = [];
    let go = () => {};
    engine.sendMessage = async (input) => {
      sent.push(input.body || 'file');
      if (input.media) await new Promise<void>((ok) => (go = ok));
      return real(input);
    };
    paste(1);
    await settle();
    enter();
    enter();
    await settle();
    act(() => s().setDraft(A, 'words'));
    enter();
    enter();
    await settle();
    expect(sent).toEqual(['file', 'words']);
    go();
    await settle();
  });

  it('a change that failed after leaving comes back as a change', async () => {
    let refuse = () => {};
    engine.editMessage = () => new Promise((_, no) => (refuse = () => no(new Error('offline'))));
    act(() => s().setComposerMode('edit', mine));
    act(() => s().setDraft(A, 'better'));
    enter();
    await act(() => s().selectChat(B));
    refuse();
    await settle();
    expect(s().composer.draftByChat[A]).toBeUndefined();
    await act(() => s().selectChat(A));
    await settle();
    expect(s().composer).toMatchObject({ mode: 'edit', targetMessage: { id: mine.id } });
    expect(box().value).toBe('better');
  });

  const record = async () => {
    fireEvent.click(screen.getByRole('button', { name: /record/i }));
    await settle();
    expect(s().composer.mode).toBe('voice');
  };

  it('never puts a recording into another chat', async () => {
    await record();
    await act(() => s().selectChat(B));
    await settle();
    const real = engine.listMessages.bind(engine);
    let go = () => {};
    engine.listMessages = async (input) => {
      if (input.chatId === A) await new Promise<void>((ok) => (go = ok));
      return real(input);
    };
    act(() => s().notice!.undo!());
    await act(() => s().selectChat(C));
    go();
    await settle();
    expect(s().activeChatId).toBe(C);
    expect(s().composer.mode).toBe('idle');
    expect(s().notice?.undo).toBeDefined();
    act(() => s().notice!.undo!());
    await settle();
    go();
    await settle();
    expect(s().activeChatId).toBe(A);
    expect(s().composer.mode).toBe('voice');
  });

  it('does not call a recording unsent that is on its way', async () => {
    await record();
    const real = engine.sendMessage.bind(engine);
    let go = () => {};
    engine.sendMessage = async (input) => {
      await new Promise<void>((ok) => (go = ok));
      return real(input);
    };
    fireEvent.click(screen.getByRole('button', { name: /^send/i }));
    await settle();
    await act(() => s().selectChat(B));
    await settle();
    expect(s().notice?.text ?? '').not.toMatch(/not sent/);
    go();
    await settle();
  });

  it('knows a group that the filtered list leaves out', async () => {
    const group = s().chats.find((c) => c.isGroup)!.id;
    await act(() => s().selectChat(group));
    act(() => useLannerStore.setState((p) => ({ chats: p.chats.filter((c) => c.id !== group) })));
    const send = vi.spyOn(engine, 'sendMessage');
    act(() => s().setDraft(group, 'hello @all'));
    enter();
    await settle();
    expect(send.mock.calls[0]![0].mentions).toEqual([expect.objectContaining({ id: 'all' })]);
  });
});
