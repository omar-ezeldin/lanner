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
vi.mock('@/lib/recorder', async (real) => ({ ...(await real<object>()), startRecording: () => Promise.resolve({ ...recorder }) }));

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

  /** Every sending waits for its own word: `no[0]()` refuses the first. */
  const refusing = () => {
    const no: (() => void)[] = [];
    engine.sendMessage = () => new Promise((_, reject) => no.push(() => reject(new Error('offline'))));
    return no;
  };
  const go = async (id: string) => {
    await act(() => s().selectChat(id));
    await settle();
  };

  it('words that failed never get into a change that is being made', async () => {
    const no = refusing();
    const edit = vi.spyOn(engine, 'editMessage');
    act(() => s().setDraft(A, 'secret new words'));
    enter();
    await settle();
    act(() => s().setComposerMode('edit', mine));
    await settle();
    no[0]!();
    await settle();
    expect(box().value).toBe(mine.body);
    enter();
    await settle();
    expect(edit.mock.calls.map((c) => c[0].text)).toEqual([mine.body]);
    expect(box().value).toBe('secret new words');
  });

  it('a file that failed waits until the change is made', async () => {
    const no = refusing();
    paste(1);
    await settle();
    enter();
    await settle();
    act(() => s().setComposerMode('edit', mine));
    act(() => s().setDraft(A, 'better'));
    no[0]!();
    await settle();
    expect(s().composer.mode).toBe('edit');
    expect(box().value).toBe('better');
    fireEvent.keyDown(box(), { key: 'Escape' });
    await settle();
    expect(screen.getByText(/f0\.zip/)).toBeTruthy();
  });

  it('a file and words that failed after leaving are both there again', async () => {
    const no = refusing();
    paste(1);
    await settle();
    enter();
    await settle();
    act(() => s().setDraft(A, 'words'));
    enter();
    await settle();
    await go(B);
    no[0]!();
    await settle();
    no[1]!();
    await settle();
    await go(A);
    expect(screen.getByText(/f0\.zip/)).toBeTruthy();
    expect(box().value).toBe('words');
  });

  it('never holds more than ten files, and brings the others when there is room', async () => {
    const no = refusing();
    paste(10);
    await settle();
    enter();
    await settle();
    paste(10);
    await settle();
    no[0]!();
    await settle();
    const send = vi.fn((_: unknown) => new Promise(() => {}));
    engine.sendMessage = send as never;
    expect(screen.getAllByText(/f\d\.zip/)).toHaveLength(10);
    fireEvent.keyDown(box(), { key: 'Escape' });
    await settle();
    expect(screen.getAllByText(/f\d\.zip/)).toHaveLength(10);
  });

  /** Everything sent or changed waits here until it is let through or refused. */
  const hold = (what: 'sendMessage' | 'editMessage') => {
    const real = engine[what].bind(engine) as (i: never) => Promise<MessageRecord>;
    const q: { text: string; ok: () => void; no: () => void }[] = [];
    engine[what] = ((input: { text?: string; body?: string }) =>
      new Promise((ok, no) =>
        q.push({ text: input.text ?? input.body ?? '', ok: () => ok(real(input as never)), no: () => no(new Error('offline')) }),
      )) as never;
    return q;
  };
  const type = (text: string) => act(() => s().setDraft(A, text));
  const change = async (text?: string) => {
    act(() => s().setComposerMode('edit', mine));
    if (text) type(text);
    await settle();
  };
  const esc = async () => {
    fireEvent.keyDown(box(), { key: 'Escape' });
    await settle();
  };
  const press = async (label: string) => {
    expect(s().notice?.next?.label).toBe(label);
    act(() => s().notice!.next!.run());
    await settle();
  };
  const sendIt = async () => {
    fireEvent.click(screen.getByRole('button', { name: /^send/i }));
    await settle();
  };

  it('a change that failed beside a new file waits for its button, and for the file', async () => {
    const q = hold('editMessage');
    await change('better');
    enter();
    await settle();
    paste(1);
    await settle();
    q[0]!.no();
    await settle();
    await press('Edit again');
    expect(s().composer.mode).toBe('idle');
    await esc();
    expect(s().composer.mode).toBe('idle');
    await press('Edit again');
    expect(s().composer).toMatchObject({ mode: 'edit', targetMessage: { id: mine.id } });
    expect(box().value).toBe('better');
  });

  it('a failed change never opens under the fingers', async () => {
    const q = hold('editMessage');
    await change('better');
    enter();
    await settle();
    await esc();
    type('see you at');
    q[0]!.no();
    await settle();
    expect(s().composer.mode).toBe('idle');
    expect(box().value).toBe('see you at');
    enter();
    await settle();
    expect(s().composer.mode).toBe('idle');
    expect(q).toHaveLength(1);
    await act(() => s().selectChat(B));
    await act(() => s().selectChat(A));
    await settle();
    expect(box().value).toBe('better');
  });

  it('a failed change doesn’t open after an answer either', async () => {
    const q = hold('editMessage');
    await change('better');
    enter();
    await settle();
    act(() => s().setComposerMode('reply', mine));
    type('answer');
    q[0]!.no();
    await settle();
    enter();
    await settle();
    expect(s().composer.mode).toBe('idle');
    expect(box().value).toBe('');
  });

  it('a change begun again shows what the failed one said', async () => {
    const q = hold('editMessage');
    await change('better');
    enter();
    await settle();
    await esc();
    await change();
    q[0]!.no();
    await settle();
    expect(box().value).toBe('better');
  });

  it('two texts that failed come back in their order, before what was typed since', async () => {
    const q = hold('sendMessage');
    for (const text of ['one', 'two']) {
      type(text);
      enter();
      await settle();
    }
    type('since');
    q[0]!.no();
    await settle();
    q[1]!.no();
    await settle();
    expect(box().value).toBe('one\ntwo\nsince');
  });

  it('the same words sent twice come back twice', async () => {
    const q = hold('sendMessage');
    for (const text of ['ok', 'ok']) {
      type(text);
      enter();
      await settle();
    }
    q[0]!.no();
    await settle();
    q[1]!.no();
    await settle();
    expect(box().value).toBe('ok\nok');
  });

  it('words that fail again without a connection stay as they are', async () => {
    const q = hold('sendMessage');
    type('hi');
    enter();
    await settle();
    q[0]!.no();
    await settle();
    expect(box().value).toBe('hi');
    act(() => useLannerStore.setState((s) => ({ accounts: s.accounts.map((a) => ({ ...a, connectionState: 'reconnecting' as const })) })));
    for (const i of [1, 2]) {
      enter();
      await settle();
      q[i]!.no();
      await settle();
      expect(box().value).toBe('hi');
    }
  });

  it('a failed text never lands in the middle of a sentence', async () => {
    const q = hold('sendMessage');
    for (const text of ['one', 'two']) {
      type(text);
      enter();
      await settle();
    }
    q[0]!.no();
    await settle();
    type('one more thing');
    q[1]!.no();
    await settle();
    expect(box().value).toBe('one more thing\ntwo');
  });

  it('a recording that arrives leaves the next one alone', async () => {
    const q = hold('sendMessage');
    await record();
    await sendIt();
    await act(() => s().selectChat(B));
    await settle();
    await record();
    vi.mocked(recorder.cancel).mockClear();
    q[0]!.ok();
    await settle();
    await settle();
    expect(s().composer.mode).toBe('voice');
    expect(recorder.cancel).not.toHaveBeenCalled();
  });

  it('a recording that arrives leaves what is typed alone, and closes its own box', async () => {
    const q = hold('sendMessage');
    await record();
    await sendIt();
    await act(() => s().selectChat(B));
    await act(() => s().selectChat(A));
    type('half a message');
    q[0]!.ok();
    await settle();
    await settle();
    expect(box().value).toBe('half a message');
    type('');
    await settle();
    await record();
    await sendIt();
    q[1]!.ok();
    await settle();
    expect(s().composer.mode).toBe('idle');
  });

  it('the way back to a recording outlives other notices and another account', async () => {
    await record();
    await act(() => s().selectChat(B));
    await settle();
    act(() => s().showNotice('Something else'));
    act(() => s().hideNotice());
    await settle();
    expect(s().notice?.text).toBe('Your recording was not sent');
    await act(() => s().switchAccount(s().accounts.find((a) => a.id !== s().activeAccountId)!.id));
    await settle();
    expect(s().notice?.undo).toBeDefined();
    act(() => {
      const { undo } = s().notice!;
      s().hideNotice();
      undo!();
    });
    await settle();
    await settle();
    expect(s().activeChatId).toBe(A);
    expect(s().composer.mode).toBe('voice');
    expect(s().notice?.text).toBeUndefined();
  });

  it('what is written after Enter on a change stays', async () => {
    const ok: (() => void)[] = [];
    const real = engine.editMessage.bind(engine);
    engine.editMessage = async (input) => {
      await new Promise<void>((r) => ok.push(r));
      return real(input);
    };
    act(() => s().setComposerMode('edit', mine));
    act(() => s().setDraft(A, 'better'));
    enter();
    await settle();
    fireEvent.keyDown(box(), { key: 'Escape' });
    await settle();
    act(() => s().setComposerMode('edit', mine));
    act(() => s().setDraft(A, 'third'));
    await settle();
    ok[0]!();
    await settle();
    expect(box().value).toBe('third');
    enter();
    await settle();
    ok[1]!();
    await settle();
    expect(s().composer.mode).toBe('idle');
    expect(s().messagesByChat[A]!.find((m) => m.id === mine.id)?.body).toBe('third');
  });

  const back = async () => {
    act(() => s().notice!.undo!());
    await settle();
    await settle();
  };

  it('a recording that failed after leaving and coming back can be fetched', async () => {
    const no = refusing();
    await record();
    fireEvent.click(screen.getByRole('button', { name: /^send/i }));
    await settle();
    await go(B);
    await go(A);
    no[0]!();
    await settle();
    await back();
    expect(s().composer.mode).toBe('voice');
    fireEvent.click(screen.getByRole('button', { name: /^send/i }));
    await settle();
    expect(no).toHaveLength(2);
  });

  it('a recording comes back into its own account', async () => {
    const other = s().accounts.find((a) => a.id !== s().activeAccountId)!.id;
    const first = s().activeAccountId;
    const no = refusing();
    await record();
    fireEvent.click(screen.getByRole('button', { name: /^send/i }));
    await settle();
    await act(() => s().switchAccount(other));
    await settle();
    no[0]!();
    await settle();
    await back();
    expect(s()).toMatchObject({ activeAccountId: first, activeChatId: A, composer: { mode: 'voice' } });
    fireEvent.click(screen.getByRole('button', { name: /^send/i }));
    await settle();
    expect(no).toHaveLength(2);
  });

  it.each(['another account', 'a chat that must be read first'])('a recording is not thrown away by %s', async (to) => {
    vi.mocked(recorder.cancel).mockClear();
    await record();
    if (to === 'another account') await act(() => s().switchAccount(s().accounts.find((a) => a.id !== s().activeAccountId)!.id));
    // The box goes away meanwhile
    else act(() => useLannerStore.setState({ activeChatId: null }));
    await settle();
    expect(recorder.cancel).not.toHaveBeenCalled();
    expect(s().composer.mode).toBe('idle');
    await back();
    expect(s()).toMatchObject({ activeChatId: A, composer: { mode: 'voice' } });
  });

  it('a recording that may be heard only once stays that way when it comes back', async () => {
    const send = vi.spyOn(engine, 'sendMessage');
    await record();
    fireEvent.click(screen.getByRole('button', { name: 'Can be listened to only once' }));
    await act(() => s().selectChat(B));
    await settle();
    await back();
    fireEvent.click(screen.getByRole('button', { name: /^send/i }));
    await settle();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ chatId: A, viewOnce: true }));
  });

  const writePoll = async () => {
    fireEvent.click(screen.getByRole('button', { name: /attach|add|more/i }));
    await settle();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Poll' }));
    await settle();
    for (const [name, value] of [['Question', 'When?'], ['Answer 1', 'Now'], ['Answer 2', 'Later']]) fireEvent.change(screen.getByLabelText(name!), { target: { value } });
  };

  it('a poll made while a message is changed is a new message', async () => {
    const edit = vi.spyOn(engine, 'editMessage');
    const send = vi.spyOn(engine, 'sendMessage');
    act(() => s().setComposerMode('edit', mine));
    await settle();
    await writePoll();
    fireEvent.submit(screen.getByLabelText('Question').closest('form')!);
    await settle();
    expect(edit).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ kind: 'poll', chatId: A }));
  });

  it('a poll being written doesn’t come along into the next chat', async () => {
    await writePoll();
    await act(() => s().selectChat(B));
    await waitFor(() => expect(screen.queryByLabelText('Question')).toBeNull());
  });

  it('Esc throws a recording away, also the second one', async () => {
    vi.mocked(recorder.cancel).mockClear();
    for (const times of [1, 2]) {
      await record();
      act(() => s().clearComposerTarget());
      await settle();
      expect(recorder.cancel).toHaveBeenCalledTimes(times);
    }
  });
});
