import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MotionConfig } from 'motion/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/components/AppShell';
import { initStore, resetStore, useLannerStore } from '@/store/useLannerStore';
import { createTransport, type Transport } from '@/transport';

class MockResizeObserver {
  private cb: ResizeObserverCallback;
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb;
  }
  observe(target: Element) {
    const isItem = target.hasAttribute('data-index');
    const height = isItem ? 64 : 640;
    this.cb(
      [
        {
          target,
          contentRect: {
            width: 820,
            height,
            top: 0,
            left: 0,
            bottom: height,
            right: 820,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          },
          borderBoxSize: [{ inlineSize: 820, blockSize: height }],
          contentBoxSize: [{ inlineSize: 820, blockSize: height }],
          devicePixelContentBoxSize: [{ inlineSize: 820, blockSize: height }],
        } as unknown as ResizeObserverEntry,
      ],
      this as unknown as ResizeObserver,
    );
  }
  unobserve() {}
  disconnect() {}
}

beforeAll(() => {
  globalThis.ResizeObserver =
    MockResizeObserver as unknown as typeof ResizeObserver;

  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() {
      return this.hasAttribute('data-index') ? 64 : 640;
    },
  });

  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return 820;
    },
  });

  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get() {
      const child = this.firstElementChild as HTMLElement | null;
      const inlineHeight = child?.style?.height
        ? Number.parseFloat(child.style.height)
        : Number.NaN;
      if (!Number.isNaN(inlineHeight) && inlineHeight > 0) {
        return inlineHeight;
      }
      return this.clientHeight;
    },
  });

  HTMLElement.prototype.getBoundingClientRect = function () {
    const isItem = this.hasAttribute('data-index');
    const height = isItem ? 64 : 640;
    const width = 820;
    return {
      width,
      height,
      top: 0,
      left: 0,
      bottom: height,
      right: width,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    };
  };

  HTMLElement.prototype.scrollTo = function scrollTo(
    arg1?: ScrollToOptions | number,
    arg2?: number,
  ) {
    const top =
      typeof arg1 === 'number'
        ? (arg2 ?? 0)
        : (arg1?.top ?? this.scrollTop);
    this.scrollTop = top;
    this.dispatchEvent(new Event('scroll'));
  };
});

// No microphone in the test page
vi.mock('@/lib/recorder', async (original) => ({
  ...(await original<typeof import('@/lib/recorder')>()),
  startRecording: async () => ({
    time: () => 1000,
    live: () => true,
    pause: () => {},
    letGo: async () => true,
    resume: async () => {},
    levels: [0.4, 0.7],
    speaker: null as never,
    sound: async () => [],
    stop: async () => ({ url: 'blob:take', mimeType: 'audio/ogg', durationMs: 1000, waveform: [0.4, 0.7] }),
    cancel: () => {},
  }),
}));

describe('AppShell', () => {
  let activeTransport: Transport;

  beforeEach(async () => {
    resetStore();
    activeTransport = createTransport({
      fastTimers: true,
      disableAutoReply: true,
    });
    await initStore(activeTransport);
  });

  afterEach(() => {
    cleanup();
    resetStore();
  });

  function renderShell() {
    return render(
      <MotionConfig reducedMotion="always">
        <AppShell />
      </MotionConfig>,
    );
  }

  it('renders the three-pane workspace with rail, sidebar, timeline, and composer', async () => {
    renderShell();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Personal' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: /write a message/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('log', { name: /message history/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('switches accounts cleanly between Personal and Work', async () => {
    const user = userEvent.setup();
    renderShell();

    const workButton = screen.getByRole('button', {
      name: /work account/i,
    });
    await user.click(workButton);

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 1, name: 'Work' }),
      ).toBeInTheDocument();
    });
    expect(workButton).toHaveAttribute('aria-pressed', 'true');
  });

  it('toggles theme between Warm Obsidian and Warm Alabaster', async () => {
    const user = userEvent.setup();
    renderShell();

    expect(document.documentElement.dataset.theme).toBe('obsidian');

    const themeButton = screen.getByRole('button', {
      name: /switch to light theme/i,
    });
    await user.click(themeButton);

    expect(document.documentElement.dataset.theme).toBe('alabaster');
    expect(
      screen.getByRole('button', { name: /switch to dark theme/i }),
    ).toBeInTheDocument();
  });

  it('sends a new message and renders it in the timeline', async () => {
    const user = userEvent.setup();
    renderShell();

    const timeline = screen.getByRole('log', { name: /message history/i });
    const composer = screen.getByRole('textbox', { name: /write a message/i });
    await user.type(composer, 'Ship the warm minimal shell!{Enter}');

    await waitFor(() => {
      expect(
        within(timeline).getByText('Ship the warm minimal shell!'),
      ).toBeInTheDocument();
    });
    expect(composer).toHaveValue('');
  });

  it('renders Arabic messages with automatic dir="rtl" and lang="ar" while keeping timestamps LTR', async () => {
    const user = userEvent.setup();
    renderShell();

    const timeline = screen.getByRole('log', { name: /message history/i });
    const arabicText = 'السلام عليكم، التصميم الجديد مريح جداً للعين';
    const composer = screen.getByRole('textbox', { name: /write a message/i });
    await user.type(composer, `${arabicText}{Enter}`);

    const messageNode = await within(timeline).findByText(arabicText);
    expect(messageNode.closest('[dir]')).toHaveAttribute('dir', 'rtl');
    expect(messageNode.closest('[lang]')).toHaveAttribute('lang', 'ar');

    const article = messageNode.closest('article');
    expect(article).not.toBeNull();
    const timeEl = article?.querySelector('time');
    expect(timeEl?.parentElement).toHaveAttribute('dir', 'ltr');
  });

  it('opens the right drawer and turns slow animations on in the settings and off in the chat', async () => {
    const user = userEvent.setup();
    renderShell();

    await user.click(
      screen.getByRole('button', {
        name: /^open the details$/i,
      }),
    );

    expect(
      screen.getByRole('complementary', { name: /chat details/i }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^settings/i }));
    await user.click(screen.getByRole('button', { name: /^look/i }));
    await user.click(screen.getByRole('switch', { name: /slow animations/i }));
    expect(useLannerStore.getState().slowMo).toBe(true);
    await user.click(screen.getByRole('button', { name: /turn off/i }));
    expect(useLannerStore.getState().slowMo).toBe(false);
  });

  it('prioritizes Escape to clear composer reply mode before closing the right drawer', async () => {
    const user = userEvent.setup();
    renderShell();

    // Open right drawer
    await user.click(
      screen.getByRole('button', {
        name: /^open the details$/i,
      }),
    );
    expect(
      screen.getByRole('complementary', { name: /chat details/i }),
    ).toBeInTheDocument();

    // Enter reply mode on a visible message
    const timeline = screen.getByRole('log', { name: /message history/i });
    const bubbles = within(timeline).getAllByRole('article');
    // The buttons exist only for the message being pointed at
    expect(screen.queryByRole('button', { name: /forward message/i })).not.toBeInTheDocument();
    await user.hover(bubbles[bubbles.length - 1]!);
    expect(await screen.findByRole('button', { name: /forward message/i })).toBeInTheDocument();
    fireEvent.contextMenu(bubbles[bubbles.length - 1]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: /^reply/i }));
    expect(screen.getByText(/^reply to /i)).toBeInTheDocument();

    // First Escape clears reply mode while keeping right drawer open
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByText(/^reply to /i)).not.toBeInTheDocument();
    });
    expect(
      screen.getByRole('complementary', { name: /chat details/i }),
    ).toBeInTheDocument();

    // Second Escape closes the right drawer
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(
        screen.queryByRole('complementary', {
          name: /chat details/i,
        }),
      ).not.toBeInTheDocument();
    });
  });

  it('supports Ctrl+K with Arabic keyboard key via physical e.code KeyK', async () => {
    renderShell();

    // Simulate Arabic layout pressing Ctrl+K (e.key === 'ن', e.code === 'KeyK')
    fireEvent.keyDown(window, { key: 'ن', code: 'KeyK', ctrlKey: true });

    expect(
      await screen.findByRole('dialog', {
        name: /quick search/i,
      }),
    ).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', {
          name: /quick search/i,
        }),
      ).not.toBeInTheDocument();
    });
  });

  it('changes chat with Alt and the arrows, and answers the last message with Alt+R', async () => {
    renderShell();
    const first = useLannerStore.getState().activeChatId;
    fireEvent.keyDown(document.body, { key: 'ArrowDown', altKey: true });
    await waitFor(() => expect(useLannerStore.getState().activeChatId).not.toBe(first));
    fireEvent.keyDown(document.body, { key: 'ArrowUp', altKey: true });
    await waitFor(() => expect(useLannerStore.getState().activeChatId).toBe(first));
    fireEvent.keyDown(document.body, { key: 'ق', code: 'KeyR', altKey: true });
    expect(await screen.findByText(/^reply to /i)).toBeInTheDocument();
  });

  it('puts everything that is typed into the message box, wherever the focus is', async () => {
    const user = userEvent.setup();
    renderShell();
    const box = screen.getByRole('textbox', { name: /write a message/i });
    expect(document.activeElement).toBe(box);
    screen.getByRole('button', { name: /^settings/i }).focus();
    const chat = useLannerStore.getState().activeChatId;
    await user.keyboard('jkr');
    expect(box).toHaveValue('jkr');
    expect(useLannerStore.getState().activeChatId).toBe(chat);
  });

  it('takes back an archived chat, with its pin, and a deleted message', async () => {
    const user = userEvent.setup();
    renderShell();
    const store = useLannerStore.getState;
    const chat = store().chats[0]!;
    expect(chat.isPinned).toBe(true);
    await user.click(screen.getByRole('button', { name: `Options for ${chat.title}` }));
    await user.click(screen.getByRole('menuitem', { name: 'Archive' }));
    await waitFor(() => expect(store().chats.some((c) => c.id === chat.id)).toBe(false));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(store().chats.find((c) => c.id === chat.id)?.isPinned).toBe(true));

    const spy = vi.spyOn(activeTransport, 'deleteMessage');
    const mine = store().messagesByChat[chat.id]!.filter((m) => m.fromMe).at(-1)!;
    await store().deleteMessage(chat.id, mine.id, 'me');
    const now = () => store().messagesByChat[chat.id]!.find((m) => m.id === mine.id)!;
    expect(now().deleted).toBe(true);
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(now()).toEqual(mine);
    expect(spy).not.toHaveBeenCalled();
  });

  it('deletes for everyone without a wait, and puts the text back in the box', async () => {
    const user = userEvent.setup();
    renderShell();
    const store = useLannerStore.getState;
    const box = await screen.findByRole('textbox', { name: /write a message/i });
    await user.type(box, 'Sent by mistake{Enter}');
    const mine = () => store().messagesByChat[store().activeChatId!]!.filter((m) => m.fromMe).at(-1)!;
    await waitFor(() => expect(mine().body).toBe('Sent by mistake'));
    const spy = vi.spyOn(activeTransport, 'deleteMessage');
    const sent = store().deleteMessage(mine().chatId, mine().id);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ scope: 'everyone' }));
    await sent;
    await user.type(box, 'typed');
    await user.click(await screen.findByRole('button', { name: 'Write again' }));
    expect(box).toHaveValue('Sent by mistake\ntyped');
    expect(screen.queryByRole('button', { name: 'Write again' })).not.toBeInTheDocument();
    expect(mine().deleted).toBe(true);
  });

  it('says so when a delete did not reach the others', async () => {
    renderShell();
    const store = useLannerStore.getState;
    const chat = store().chats[0]!;
    const mine = store().messagesByChat[chat.id]!.filter((m) => m.fromMe).at(-1)!;
    vi.spyOn(activeTransport, 'deleteMessage').mockRejectedValueOnce(new Error('offline'));
    await store().deleteMessage(chat.id, mine.id);
    expect(store().messagesByChat[chat.id]!.find((m) => m.id === mine.id)!.deleted).toBeFalsy();
    expect(store().takenBack).toEqual({});
    expect(await screen.findByText(/others can still see it/i)).toBeInTheDocument();
  });

  it('starts a chat with a contact or a number, and lists it once something is written', async () => {
    const user = userEvent.setup();
    renderShell();
    const store = useLannerStore.getState;
    await user.click(screen.getByRole('button', { name: /^new chat/i }));
    const who = screen.getByRole('searchbox', { name: /name or phone number/i });
    expect(who).toHaveFocus();
    await user.click(await screen.findByRole('button', { name: /laila samir/i }));
    await waitFor(() => expect(store().activeChatId).toBe('direct-1000000021'));
    const box = await screen.findByRole('textbox', { name: /write a message/i });
    await waitFor(() => expect(box).toHaveFocus());
    expect(store().chats.some((c) => c.title === 'Laila Samir')).toBe(false);
    await user.type(box, 'Hi Laila{Enter}');
    await waitFor(() => expect(store().chats.some((c) => c.title === 'Laila Samir')).toBe(true));

    // Somebody there is a chat with already: that one opens, even by number
    fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN', altKey: true });
    await user.type(await screen.findByRole('searchbox', { name: /name or phone/i }), '0100 000 0001{Enter}');
    await waitFor(() => expect(store().activeChatId).toBe('chat-ziad'));
  }, 15_000);

  it('finds messages, not only chats, and opens the one that is chosen', async () => {
    const user = userEvent.setup();
    renderShell();
    await user.type(screen.getByRole('searchbox', { name: /search chats and messages/i }), 'printer closes');
    await user.click(await screen.findByRole('button', { name: /winter event team.*printer/i }));
    await waitFor(() => expect(useLannerStore.getState().activeChatId).toBe('chat-lanner-core'));
  });

  it('emits outbound sendPresence signals while typing and recording voice notes', async () => {
    const user = userEvent.setup();
    const presenceSpy = vi.spyOn(activeTransport, 'sendPresence');
    renderShell();

    const activeChatId = useLannerStore.getState().activeChatId!;
    const composer = screen.getByRole('textbox', { name: /write a message/i });
    await user.type(composer, 'Hi');

    expect(presenceSpy).toHaveBeenCalledWith({
      accountId: expect.any(String),
      chatId: activeChatId,
      state: 'composing',
    });

    // Clearing the draft emits paused
    await user.clear(composer);
    expect(presenceSpy).toHaveBeenCalledWith({
      accountId: expect.any(String),
      chatId: activeChatId,
      state: 'paused',
    });

    // Entering voice recording emits recording; discarding emits paused
    await user.click(
      screen.getByRole('button', { name: /record a voice message/i }),
    );
    expect(presenceSpy).toHaveBeenCalledWith({
      accountId: expect.any(String),
      chatId: activeChatId,
      state: 'recording',
    });

    const discardBtn = await screen.findByRole('button', {
      name: /throw the recording away/i,
    });
    await user.click(discardBtn);
    expect(presenceSpy).toHaveBeenCalledWith({
      accountId: expect.any(String),
      chatId: activeChatId,
      state: 'paused',
    });
  });

  it('says that a message is missing only in the chat it was looked for in', async () => {
    const user = userEvent.setup();
    renderShell();
    const store = useLannerStore.getState;
    const look = async () => {
      const box = screen.getByRole('searchbox', { name: /search chats and messages/i });
      await user.clear(box);
      await user.type(box, 'old monitor');
      await user.click(await screen.findByRole('button', { name: /youssef.*old monitor/i }));
    };
    const { loadUntil } = store();
    const asked: ((there: boolean) => void)[] = [];
    useLannerStore.setState({ loadUntil: () => new Promise<boolean>((r) => void asked.push(r)) });
    await look();
    const found = 'chat-youssef';
    await waitFor(() => expect(asked).toHaveLength(1));
    const other = store().chats.find((c) => c.id !== found)!.id;
    await act(async () => store().selectChat(other));
    await act(async () => asked[0]!(false));
    expect(store().notice).toBeNull();
    await look();
    await waitFor(() => expect(asked).toHaveLength(2));
    expect(store().activeChatId).toBe(found);
    await act(async () => asked[1]!(false));
    expect(store().notice?.text).toMatch(/isn’t here/);
    useLannerStore.setState({ loadUntil });
  });

  it('opens the right-click context menu on a message bubble and closes on Escape', async () => {
    const user = userEvent.setup();
    renderShell();

    const timeline = screen.getByRole('log', { name: /message history/i });
    const composer = screen.getByRole('textbox', { name: /write a message/i });
    await user.type(composer, 'Context menu check{Enter}');

    const msgNode = await within(timeline).findByText('Context menu check');
    const article = msgNode.closest('article')!;
    fireEvent.contextMenu(article, { clientX: 240, clientY: 220 });

    const menu = await screen.findByRole('menu', {
      name: /message options/i,
    });
    expect(within(menu).getByRole('menuitem', { name: /^reply/i })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: /^copy$/i })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    await waitFor(() => {
      expect(
        screen.queryByRole('menu', { name: /message options/i }),
      ).not.toBeInTheDocument();
    });
  });

  it('gives the keys back to the message box as soon as quick search closes', async () => {
    const user = userEvent.setup();
    renderShell();
    const box = (await screen.findAllByRole('textbox')).find(
      (el) => el.tagName === 'TEXTAREA',
    )!;
    await user.click(box);
    await user.keyboard('{Control>}k{/Control}');
    expect(document.activeElement).toBe(
      screen.getByRole('combobox', { name: /find a chat/i }),
    );
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(box);
  }, 15_000);

  it('steps back through your own messages with Up, and forward and out with Down', async () => {
    const user = userEvent.setup();
    render(<AppShell />);
    const input = await screen.findByRole('textbox', { name: /write a message/i });
    const chatId = useLannerStore.getState().activeChatId!;
    const list = useLannerStore.getState().messagesByChat[chatId]!;
    const texts = list.filter((m) => m.fromMe && m.kind === 'text' && !m.deleted && m.body);
    // Two that are new enough to be changed; the one before them is too old
    const own = texts.slice(-2);
    const now = new Date().toISOString();
    act(() =>
      useLannerStore.setState((s) => ({
        messagesByChat: { ...s.messagesByChat, [chatId]: list.map((m) => (own.includes(m) ? { ...m, createdAt: now } : m)) },
      })),
    );
    const target = () => useLannerStore.getState().composer.targetMessage?.id;

    await user.click(input);
    await user.keyboard('{ArrowUp}');
    expect(target()).toBe(own.at(-1)!.id);
    await user.keyboard('{ArrowUp}');
    expect(target()).toBe(own.at(-2)!.id);
    await user.keyboard('{ArrowDown}');
    expect(target()).toBe(own.at(-1)!.id);

    // A changed text is not thrown away
    await user.keyboard('!{ArrowUp}');
    expect(target()).toBe(own.at(-1)!.id);
    await user.keyboard('{Backspace}{ArrowDown}');
    expect(useLannerStore.getState().composer.mode).toBe('idle');
  });

  it('takes a file dropped on a chat in the list: opens it and adds the file there', async () => {
    // jsdom has none
    URL.createObjectURL = () => 'blob:notes';
    URL.revokeObjectURL = () => {};
    render(<AppShell />);
    const row = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-chat-id="chat-nour"]');
      expect(el).not.toBeNull();
      return el!;
    });
    const dataTransfer = { types: ['Files'], files: [new File(['x'], 'notes.txt', { type: 'text/plain' })], dropEffect: '' };
    fireEvent.dragOver(row, { dataTransfer });
    fireEvent.drop(row, { dataTransfer });
    await waitFor(() => expect(useLannerStore.getState().activeChatId).toBe('chat-nour'));
    expect(await screen.findByRole('button', { name: 'Remove notes.txt' })).toBeInTheDocument();
  });

  it('renders voice-note seek slider and cycles playback speed cleanly', async () => {
    const user = userEvent.setup();
    renderShell();

    // Send a short voice note so a voice card is guaranteed visible in the active chat
    await user.click(
      screen.getByRole('button', { name: /record a voice message/i }),
    );
    const sendVoiceBtn = await screen.findByRole('button', {
      name: /send voice message/i,
    });
    await waitFor(() => expect(sendVoiceBtn).toBeEnabled());
    await user.click(sendVoiceBtn);

    const sliders = await screen.findAllByRole('slider', {
      name: /seek voice note/i,
    });
    const slider = sliders[sliders.length - 1]!;
    expect(slider).toHaveAttribute('aria-valuemin', '0');
    expect(slider).toHaveAttribute('aria-valuemax', '100');

    const speedBtns = screen.getAllByRole('button', {
      name: /change playback speed, currently 1x/i,
    });
    await user.click(speedBtns[speedBtns.length - 1]!);
    expect(
      (
        await screen.findAllByRole('button', {
          name: /change playback speed, currently 1\.5x/i,
        })
      ).length,
    ).toBeGreaterThan(0);

    // Pausing keeps the place
    const plays = screen.getAllByRole('button', { name: 'Play voice note' });
    await user.click(plays[plays.length - 1]!);
    // No sound here: the player would say that it is heard
    expect(useLannerStore.getState().voicePlayback.since).toBeNull();
    act(() => useLannerStore.getState().voiceGoesOn(0));
    await new Promise((r) => setTimeout(r, 400));
    await user.click(screen.getByRole('button', { name: 'Pause voice note' }));
    const paused = useLannerStore.getState().voicePlayback;
    expect(paused.isPlaying).toBe(false);
    expect(paused.progress).toBeGreaterThan(0);

    // Keyboard seek updates slider aria-valuenow
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    await waitFor(() => {
      expect(Number(slider.getAttribute('aria-valuenow'))).toBeGreaterThan(0);
    });
  }, 15_000);

  it('never offers one account the name of another', async () => {
    useLannerStore.setState((s) => ({ accounts: s.accounts.map((a) => (a.id === 'acc-work' ? { ...a, displayName: 'Studio' } : a)) }));
    render(<AppShell />);
    await userEvent.click(screen.getByRole('button', { name: /^Settings/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Your profile' }));
    expect(await screen.findByLabelText('Name')).toBeTruthy();
    await act(() => useLannerStore.getState().switchAccount('acc-work'));
    expect((screen.queryByLabelText('Name') as HTMLInputElement | null)?.value ?? 'Studio').toBe('Studio');
  });
});
