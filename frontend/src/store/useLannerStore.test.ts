import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockEngine } from '@/transport/mockEngine';
import type { Transport } from '@/transport';
import {
  DRAFT_SAVE_DELAY_MS,
  initStore,
  resetStore,
  useLannerStore, voiceSpeedOf } from './useLannerStore';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useLannerStore', () => {
  beforeEach(async () => {
    const engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engine);
  });

  afterEach(() => {
    resetStore();
  });

  it('bootstraps active account, chats, messages, backups, and update state', () => {
    const state = useLannerStore.getState();

    expect(state.initialized).toBe(true);
    expect(state.accounts).toHaveLength(2);
    expect(state.activeAccountId).toBe('acc-personal');
    expect(state.chats.length).toBeGreaterThan(0);
    expect(state.activeChatId).toBe(state.chats[0]?.id);

    const activeChatId = state.activeChatId!;
    expect(state.messagesByChat[activeChatId]?.length).toBeGreaterThan(0);
    expect(state.backups.every((b) => b.accountId === 'acc-personal')).toBe(true);
    expect(state.updateState.availableUpdate?.version).toBe('0.2.0-canary.4');
  });

  it('enforces strict isolation when switching accounts', async () => {
    const store = useLannerStore.getState();
    store.setLightboxMediaId('media-ziad-arch');
    store.setDraft('chat-ziad', 'Personal unsent draft');
    store.setChatSearchQuery('lanner');

    await store.switchAccount('acc-work');

    const next = useLannerStore.getState();
    expect(next.activeAccountId).toBe('acc-work');
    expect(next.lightboxMediaId).toBeNull();
    expect(next.chatSearchQuery).toBe('');
    expect(next.chats.every((c) => c.accountId === 'acc-work')).toBe(true);
    expect(next.activeChatId).toBe(next.chats[0]?.id);
    expect(next.messagesByChat['chat-ziad']).toBeUndefined();
    expect(next.composer.draftByChat['chat-ziad']).toBeUndefined();
    expect(next.backups.every((b) => b.accountId === 'acc-work')).toBe(true);

    // Switching back restores Personal's isolated draft without leaking Work state
    await next.switchAccount('acc-personal');
    const back = useLannerStore.getState();
    expect(back.composer.draftByChat['chat-ziad']).toBe('Personal unsent draft');
    expect(back.messagesByChat['chat-design-guild']).toBeUndefined();
  });

  it('loads chat messages and clears unread badge when selecting an unread chat', async () => {
    await useLannerStore.getState().selectChat('chat-family');

    const state = useLannerStore.getState();
    expect(state.activeChatId).toBe('chat-family');
    expect(state.messagesByChat['chat-family']?.length).toBeGreaterThan(0);
    const familyChat = state.chats.find((c) => c.id === 'chat-family');
    expect(familyChat?.unreadCount).toBe(0);
  });

  it('handles send, reply, edit, delete, reaction, and poll voting reactively', async () => {
    await useLannerStore.getState().selectChat('chat-ziad');

    // Send message & verify live status transition via TransportEvent
    const sent = await useLannerStore.getState().sendMessage('Testing store send');
    expect(sent).not.toBeNull();
    expect(
      useLannerStore.getState().messagesByChat['chat-ziad']?.some((m) => m.id === sent!.id),
    ).toBe(true);

    await wait(80);
    const updatedMsg = useLannerStore
      .getState()
      .messagesByChat['chat-ziad']?.find((m) => m.id === sent!.id);
    expect(updatedMsg?.status).toBe('read');

    // Edit via composer mode
    useLannerStore.getState().setComposerMode('edit', updatedMsg!);
    expect(useLannerStore.getState().composer.draftByChat['chat-ziad']).toBe(
      'Testing store send',
    );
    await useLannerStore.getState().sendMessage('تعديل الرسالة عبر المتجر');
    const edited = useLannerStore
      .getState()
      .messagesByChat['chat-ziad']?.find((m) => m.id === sent!.id);
    expect(edited?.body).toBe('تعديل الرسالة عبر المتجر');
    expect(edited?.dir).toBe('rtl');
    expect(useLannerStore.getState().composer.mode).toBe('idle');

    // Reaction & delete
    await useLannerStore.getState().toggleReaction('chat-ziad', sent!.id, '🎉');
    expect(
      useLannerStore
        .getState()
        .messagesByChat['chat-ziad']?.find((m) => m.id === sent!.id)
        ?.reactions.some((r) => r.emoji === '🎉'),
    ).toBe(true);

    await useLannerStore.getState().deleteMessage('chat-ziad', sent!.id);
    expect(
      useLannerStore
        .getState()
        .messagesByChat['chat-ziad']?.find((m) => m.id === sent!.id)?.deleted,
    ).toBe(true);

    // Poll vote
    await useLannerStore.getState().selectChat('chat-family');
    await useLannerStore.getState().votePoll('chat-family', 'msg-fam-4', 'opt-fam-1');
    const pollMsg = useLannerStore
      .getState()
      .messagesByChat['chat-family']?.find((m) => m.id === 'msg-fam-4');
    expect(pollMsg?.poll?.options.find((o) => o.id === 'opt-fam-1')?.votedByMe).toBe(true);
  });

  it('sends a sticker beside the text, which stays in the box', async () => {
    await useLannerStore.getState().selectChat('chat-ziad');
    useLannerStore.getState().setDraft('chat-ziad', 'half written');
    const [sticker] = await useLannerStore.getState().listStickers();
    const sent = await useLannerStore.getState().sendMessage('', {
      kind: 'sticker',
      media: { kind: 'sticker', mimeType: sticker!.mimeType, sizeBytes: sticker!.sizeBytes, fullUrl: sticker!.url },
      keepDraft: true,
    });
    expect(sent?.kind).toBe('sticker');
    expect(useLannerStore.getState().composer.draftByChat['chat-ziad']).toBe('half written');
    // Not something shared: it stays out of the gallery
    const media = useLannerStore.getState().mediaByChat['chat-ziad'] ?? [];
    expect(media.some((m) => m.messageId === sent!.id)).toBe(false);
  });

  it('syncs theme to documentElement, toggles slowMo, and controls voice playback', () => {
    const store = useLannerStore.getState();

    expect(document.documentElement.dataset.theme).toBe('obsidian');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    store.toggleTheme();
    expect(useLannerStore.getState().theme).toBe('alabaster');
    expect(document.documentElement.dataset.theme).toBe('alabaster');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    store.toggleSlowMo();
    expect(useLannerStore.getState().slowMo).toBe(true);

    store.toggleVoicePlayback('msg-ziad-27');
    expect(useLannerStore.getState().voicePlayback.activeMessageId).toBe('msg-ziad-27');
    expect(useLannerStore.getState().voicePlayback.isPlaying).toBe(true);

    store.seekVoiceNote(0.65);
    expect(useLannerStore.getState().voicePlayback.progress).toBe(0.65);

    const note = useLannerStore.getState().voicePlayback.note!;
    const other = { ...note, id: 'another-note' };
    const speedOf = (m: typeof note) => voiceSpeedOf(useLannerStore.getState(), m);
    store.cycleVoiceSpeed(note);
    expect(useLannerStore.getState().voicePlayback.speed).toBe(1.5);
    expect(speedOf(other)).toBe(1);
    // For all: only the one with its own speed stays
    store.setVoiceSpeedForAll(2);
    expect([speedOf(note), speedOf(other)]).toEqual([1.5, 2]);
    // Back at the usual speed it follows the others again
    store.cycleVoiceSpeed(note);
    expect(useLannerStore.getState().voicePlayback.speed).toBe(2);
    store.setVoiceSpeedForAll(1);
    expect(useLannerStore.getState().voicePlayback.speed).toBe(1);

    store.toggleVoicePlayback('msg-ziad-27');
    expect(useLannerStore.getState().voicePlayback.isPlaying).toBe(false);
  });

  it('drives backups, exports, filters, and updates through the transport boundary', async () => {
    const initialBackupCount = useLannerStore.getState().backups.length;
    const backup = await useLannerStore.getState().createBackup({ encrypted: true });
    expect(backup).not.toBeNull();
    expect(useLannerStore.getState().backups.length).toBe(initialBackupCount + 1);
    expect(useLannerStore.getState().backupProgress?.progress).toBe(100);

    const exported = await useLannerStore.getState().exportChat('chat-ziad', 'json');
    expect(exported?.format).toBe('json');
    expect(useLannerStore.getState().lastExportResult?.fileName).toContain('.json');

    await useLannerStore.getState().setChatFilter('archived');
    expect(useLannerStore.getState().chats.map((c) => c.id)).toEqual(['chat-delivery']);

    await useLannerStore.getState().downloadUpdate();
    expect(useLannerStore.getState().updateState.phase).toBe('ready');

    await useLannerStore.getState().applyUpdate();
    expect(useLannerStore.getState().updateState.phase).toBe('up-to-date');
    expect(useLannerStore.getState().updateState.currentVersion).toBe('0.2.0-canary.4');
  });

  it('prevents cross-account leaks for exportChat and in-flight sendMessage/editMessage', async () => {
    // 1. switchAccount resets lastExportResult
    await useLannerStore.getState().exportChat('chat-ziad', 'json');
    expect(useLannerStore.getState().lastExportResult).not.toBeNull();

    await useLannerStore.getState().switchAccount('acc-work');
    expect(useLannerStore.getState().lastExportResult).toBeNull();

    // 2. Delayed exportChat, sendMessage, and editMessage completing after account switch do not leak
    resetStore();
    const baseEngine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    const exportDeferred = createDeferred<Awaited<ReturnType<Transport['exportChat']>>>();
    const sendDeferred = createDeferred<Awaited<ReturnType<Transport['sendMessage']>>>();
    const editDeferred = createDeferred<Awaited<ReturnType<Transport['editMessage']>>>();

    const origExport = baseEngine.exportChat.bind(baseEngine);
    const origSend = baseEngine.sendMessage.bind(baseEngine);
    const origEdit = baseEngine.editMessage.bind(baseEngine);

    const wrappedEngine = Object.assign(baseEngine, {
      exportChat: async (input: Parameters<Transport['exportChat']>[0]) => {
        const res = await origExport(input);
        return exportDeferred.promise.then(() => res);
      },
      sendMessage: async (input: Parameters<Transport['sendMessage']>[0]) => {
        const res = await origSend(input);
        return sendDeferred.promise.then(() => res);
      },
      editMessage: async (input: Parameters<Transport['editMessage']>[0]) => {
        const res = await origEdit(input);
        return editDeferred.promise.then(() => res);
      },
    });

    await initStore(wrappedEngine);
    await useLannerStore.getState().selectChat('chat-ziad');
    useLannerStore.getState().setDraft('chat-ziad', 'Draft to send before switching');

    const exportPromise = useLannerStore.getState().exportChat('chat-ziad', 'json');
    const sendPromise = useLannerStore.getState().sendMessage('Draft to send before switching');

    // Switch to Work while both are in-flight and type a Work draft
    await useLannerStore.getState().switchAccount('acc-work');
    const workChatId = useLannerStore.getState().activeChatId!;
    useLannerStore.getState().setDraft(workChatId, 'Active Work composer draft');

    exportDeferred.resolve({} as Awaited<ReturnType<Transport['exportChat']>>);
    sendDeferred.resolve({} as Awaited<ReturnType<Transport['sendMessage']>>);
    await Promise.all([exportPromise, sendPromise]);

    // Work state must remain untouched
    expect(useLannerStore.getState().lastExportResult).toBeNull();
    expect(useLannerStore.getState().composer.draftByChat[workChatId]).toBe(
      'Active Work composer draft',
    );

    // Switching back to Personal confirms chat-ziad's sent draft was cleaned up
    await useLannerStore.getState().switchAccount('acc-personal');
    expect(useLannerStore.getState().composer.draftByChat['chat-ziad']).toBeUndefined();

    // Now test edit-mode send completing after account switch
    await useLannerStore.getState().selectChat('chat-ziad');
    const targetMsg = useLannerStore.getState().messagesByChat['chat-ziad']![0]!;
    useLannerStore.getState().setComposerMode('edit', targetMsg);
    const editPromise = useLannerStore.getState().sendMessage('Edited while switching');

    await useLannerStore.getState().switchAccount('acc-work');
    useLannerStore.getState().setDraft(workChatId, 'Keep Work draft during edit');

    editDeferred.resolve({} as Awaited<ReturnType<Transport['editMessage']>>);
    await editPromise;

    expect(useLannerStore.getState().composer.draftByChat[workChatId]).toBe(
      'Keep Work draft during edit',
    );
  });

  it('guards against stale ABA switchAccount, setChatFilter, and selectChat races', async () => {
    resetStore();
    const engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    const origListChats = engine.listChats.bind(engine);
    const origListMessages = engine.listMessages.bind(engine);
    const markReadSpy = vi.spyOn(engine, 'markRead');

    const slowArchivedFilter = createDeferred<Awaited<ReturnType<Transport['listChats']>>>();
    const slowFamilyLoad = createDeferred<Awaited<ReturnType<Transport['listMessages']>>>();
    const slowPersonalAba = createDeferred<Awaited<ReturnType<Transport['listChats']>>>();

    let personalAllCalls = 0;
    let interceptPersonalAba = false;
    let interceptArchivedFilter = false;
    let interceptFamilyLoad = false;

    engine.listChats = async (input) => {
      const res = await origListChats(input);
      if (interceptArchivedFilter && input.filter === 'archived') {
        interceptArchivedFilter = false;
        return slowArchivedFilter.promise.then(() => res);
      }
      if (interceptPersonalAba && input.accountId === 'acc-personal' && input.filter === 'all') {
        personalAllCalls += 1;
        if (personalAllCalls === 1) {
          return slowPersonalAba.promise.then(() => ({
            ...res,
            items: res.items.slice(0, 1), // distinguishable stale response
          }));
        }
      }
      return res;
    };

    engine.listMessages = async (input) => {
      const res = await origListMessages(input);
      if (interceptFamilyLoad && input.chatId === 'chat-family') {
        interceptFamilyLoad = false;
        return slowFamilyLoad.promise.then(() => res);
      }
      return res;
    };

    await initStore(engine);

    // 1. Stale setChatFilter race: archived starts slow, all finishes fast
    interceptArchivedFilter = true;
    const pArchived = useLannerStore.getState().setChatFilter('archived');
    const pAll = useLannerStore.getState().setChatFilter('all');
    await pAll;
    const allChatIds = useLannerStore.getState().chats.map((c) => c.id);
    slowArchivedFilter.resolve({ items: [] });
    await pArchived;
    expect(useLannerStore.getState().chats.map((c) => c.id)).toEqual(allChatIds);

    // 2. Stale selectChat race: unread chat-family starts slow, chat-youssef finishes fast -> chat-family must NOT be marked read
    markReadSpy.mockClear();
    interceptFamilyLoad = true;
    const pFamily = useLannerStore.getState().selectChat('chat-family');
    const pYoussef = useLannerStore.getState().selectChat('chat-youssef');
    await pYoussef;
    slowFamilyLoad.resolve({ items: [] });
    await pFamily;

    expect(useLannerStore.getState().activeChatId).toBe('chat-youssef');
    expect(useLannerStore.getState().messagesByChat['chat-family']).toBeUndefined();
    expect(markReadSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ chatId: 'chat-family' }),
    );

    // 3. ABA switchAccount race: Personal (slow) -> Work -> Personal (fast) -> slow first Personal resolves
    interceptPersonalAba = true;
    const pFirstPersonal = useLannerStore.getState().switchAccount('acc-personal');
    const pWork = useLannerStore.getState().switchAccount('acc-work');
    const pSecondPersonal = useLannerStore.getState().switchAccount('acc-personal');
    await Promise.all([pWork, pSecondPersonal]);
    const fullPersonalChatCount = useLannerStore.getState().chats.length;
    expect(fullPersonalChatCount).toBeGreaterThan(1);

    slowPersonalAba.resolve({ items: [] });
    await pFirstPersonal;
    // Stale 1-item response must NOT overwrite the newer full list
    expect(useLannerStore.getState().chats.length).toBe(fullPersonalChatCount);
  });

  it('auto-marks incoming messages read for active chat and updates lastMessage status on message.status events', async () => {
    // Only for somebody who looks at the window
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    resetStore();
    const engine = new MockEngine({ fastTimers: true, disableAutoReply: false });
    await initStore(engine);
    await useLannerStore.getState().selectChat('chat-ziad');

    const sent = await useLannerStore.getState().sendMessage('Checking status and auto-reply');
    expect(sent).not.toBeNull();

    // Wait for status progression (read) and auto-reply
    await wait(180);

    const state = useLannerStore.getState();
    const ziadChat = state.chats.find((c) => c.id === 'chat-ziad');
    expect(ziadChat?.unreadCount).toBe(0);

    // Now test message.status updating chats[i].lastMessage.status & chatDetailsById[chatId].lastMessage.status
    resetStore();
    const quietEngine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(quietEngine);
    await useLannerStore.getState().selectChat('chat-youssef');

    const msg = await useLannerStore.getState().sendMessage('Receipt sync test');
    expect(
      useLannerStore.getState().chats.find((c) => c.id === 'chat-youssef')?.lastMessage?.status,
    ).toBe('sending');

    await wait(90);

    const afterState = useLannerStore.getState();
    expect(afterState.chats.find((c) => c.id === 'chat-youssef')?.lastMessage?.status).toBe('read');
    expect(afterState.chatDetailsById['chat-youssef']?.lastMessage?.status).toBe('read');
    expect(
      afterState.messagesByChat['chat-youssef']?.find((m) => m.id === msg!.id)?.status,
    ).toBe('read');
  });

  it('keeps mediaByChat and chatDetailsById fresh after URL send, edit, star, and delete', async () => {
    await useLannerStore.getState().selectChat('chat-youssef');
    const initialMediaCount = useLannerStore.getState().chatDetailsById['chat-youssef']?.mediaCount ?? 0;
    const initialLinks = (useLannerStore.getState().mediaByChat['chat-youssef'] ?? []).filter(
      (i) => i.category === 'links',
    ).length;

    const sent = await useLannerStore
      .getState()
      .sendMessage('Check out https://lanner.app/release');
    expect(useLannerStore.getState().chatDetailsById['chat-youssef']?.mediaCount).toBe(
      initialMediaCount + 1,
    );
    expect(
      (useLannerStore.getState().mediaByChat['chat-youssef'] ?? []).filter(
        (i) => i.category === 'links',
      ).length,
    ).toBe(initialLinks + 1);

    // Star message updates starredCount in chatDetailsById
    const initialStarred =
      useLannerStore.getState().chatDetailsById['chat-youssef']?.starredCount ?? 0;
    await useLannerStore.getState().starMessage('chat-youssef', sent!.id, true);
    expect(useLannerStore.getState().chatDetailsById['chat-youssef']?.starredCount).toBe(
      initialStarred + 1,
    );

    // Edit removes URL -> updates mediaByChat & mediaCount
    await useLannerStore.getState().editMessage('chat-youssef', sent!.id, 'Edited without link');
    expect(useLannerStore.getState().chatDetailsById['chat-youssef']?.mediaCount).toBe(
      initialMediaCount,
    );
    expect(
      (useLannerStore.getState().mediaByChat['chat-youssef'] ?? []).filter(
        (i) => i.category === 'links',
      ).length,
    ).toBe(initialLinks);

    // Delete updates starredCount back down
    await useLannerStore.getState().deleteMessage('chat-youssef', sent!.id);
    expect(useLannerStore.getState().chatDetailsById['chat-youssef']?.starredCount).toBe(
      initialStarred,
    );
  });

  it('deduplicates concurrent initialize() calls under StrictMode and destroys replaced transports', async () => {
    resetStore();
    const p1 = useLannerStore.getState().initialize();
    const p2 = useLannerStore.getState().initialize();
    expect(p1).toBe(p2);
    await Promise.all([p1, p2]);
    expect(useLannerStore.getState().initialized).toBe(true);

    // Subsequent initialize() without injected transport is a no-op
    await useLannerStore.getState().switchAccount('acc-work');
    await useLannerStore.getState().initialize();
    expect(useLannerStore.getState().activeAccountId).toBe('acc-work');

    // Replacing transport destroys previous transport
    const engineA = new MockEngine({ fastTimers: true, disableAutoReply: true });
    const destroySpy = vi.spyOn(engineA, 'destroy');
    await initStore(engineA);

    const engineB = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engineB);
    expect(destroySpy).toHaveBeenCalledTimes(1);
  });

  it('persists drafts via saveDraft, preserves/restores unsent draft across edit cancel, and handles updater check edge cases', async () => {
    await useLannerStore.getState().selectChat('chat-ziad');

    // setDraft syncs draftText on ChatSummary once typing pauses, not per letter
    const chatsBeforeTyping = useLannerStore.getState().chats;
    useLannerStore.getState().setDraft('chat-ziad', 'My unsent');
    useLannerStore.getState().setDraft('chat-ziad', 'My unsent message');
    await wait(10);
    expect(useLannerStore.getState().chats).toBe(chatsBeforeTyping);
    await wait(DRAFT_SAVE_DELAY_MS + 50);
    expect(
      useLannerStore.getState().chats.find((c) => c.id === 'chat-ziad')?.draftText,
    ).toBe('My unsent message');

    // Entering edit mode shows target message body, cancelling restores unsent draft
    const targetMsg = useLannerStore.getState().messagesByChat['chat-ziad']![0]!;
    useLannerStore.getState().setComposerMode('edit', targetMsg);
    expect(useLannerStore.getState().composer.draftByChat['chat-ziad']).toBe(targetMsg.body);

    useLannerStore.getState().clearComposerTarget();
    expect(useLannerStore.getState().composer.mode).toBe('idle');
    expect(useLannerStore.getState().composer.draftByChat['chat-ziad']).toBe('My unsent message');

    // Updater: ready phase does not flicker back to checking/available
    await useLannerStore.getState().downloadUpdate();
    expect(useLannerStore.getState().updateState.phase).toBe('ready');

    const observedPhases: string[] = [];
    const unsub = useLannerStore.subscribe((s) => observedPhases.push(s.updateState.phase));
    await useLannerStore.getState().checkForUpdates();
    unsub();
    expect(useLannerStore.getState().updateState.phase).toBe('ready');
    expect(observedPhases.every((p) => p === 'ready')).toBe(true);

    // Updater: checkForUpdates() error resets phase to 'error' instead of hanging in 'checking'
    resetStore();
    const failingEngine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    failingEngine.checkForUpdates = async () => {
      throw new Error('Network unreachable');
    };
    await initStore(failingEngine);

    await expect(useLannerStore.getState().checkForUpdates()).rejects.toThrow('Network unreachable');
    expect(useLannerStore.getState().updateState.phase).toBe('error');
    expect(useLannerStore.getState().updateState.error).toBe('Network unreachable');
  });

  it('keeps everybody who types apart, and ends it when their message comes', async () => {
    resetStore();
    const engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engine);
    const { chats, messagesByChat, activeAccountId } = useLannerStore.getState();
    const group = chats.find((c) => c.isGroup)!;
    const emit = (event: object) =>
      (engine as unknown as { emit: (e: object) => void }).emit({ accountId: activeAccountId, chatId: group.id, ...event });
    const who = () => useLannerStore.getState().typingByChat[group.id]?.people.map((p) => p.id);

    emit({ type: 'typing.changed', participantId: 'a', participantName: 'Ann', state: 'typing' });
    emit({ type: 'typing.changed', participantId: 'b', participantName: 'Ben', state: 'recording' });
    expect(who()).toEqual(['b', 'a']);
    emit({ type: 'typing.changed', participantId: 'b', participantName: 'Ben', state: 'online' });
    expect(who()).toEqual(['a']);

    const old = Object.values(messagesByChat).flat()[0]!;
    emit({ type: 'message.created', message: { ...old, id: 'from-c', chatId: group.id, fromMe: false, senderId: 'c', senderName: 'Cem' } });
    expect(who()).toEqual(['a']);
    emit({ type: 'message.created', message: { ...old, id: 'from-a', chatId: group.id, fromMe: false, senderId: 'a', senderName: 'Ann' } });
    expect(useLannerStore.getState().typingByChat[group.id]).toBeNull();
  });

  it('forwards sendPresence scoped to activeAccountId, no-ops without account/chatId, and swallows disconnects', async () => {
    resetStore();
    const engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engine);

    await useLannerStore.getState().sendPresence('chat-ziad', 'composing');
    expect(engine.getLastOutboundPresence('acc-personal', 'chat-ziad')).toBe('composing');
    expect(useLannerStore.getState().typingByChat['chat-ziad']).toBeUndefined();

    // No-op when chatId is empty
    const spy = vi.spyOn(engine, 'sendPresence');
    await useLannerStore.getState().sendPresence('', 'paused');
    expect(spy).not.toHaveBeenCalled();

    // Scoped to switched account
    await useLannerStore.getState().switchAccount('acc-work');
    await useLannerStore.getState().sendPresence('chat-design-guild', 'recording');
    expect(engine.getLastOutboundPresence('acc-work', 'chat-design-guild')).toBe('recording');
    expect(engine.getLastOutboundPresence('acc-personal', 'chat-design-guild')).toBeUndefined();

    // Swallows disconnects without throwing
    engine.destroy();
    await expect(
      useLannerStore.getState().sendPresence('chat-design-guild', 'paused'),
    ).resolves.toBeUndefined();

    // No-op when activeAccountId is null
    resetStore();
    await expect(
      useLannerStore.getState().sendPresence('chat-ziad', 'composing'),
    ).resolves.toBeUndefined();
  });
});
