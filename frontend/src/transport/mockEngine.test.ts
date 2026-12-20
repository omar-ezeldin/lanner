import { afterEach, describe, expect, it } from 'vitest';
import { MockEngine } from './mockEngine';
import { LannerTransportError, type TransportEvent } from './types';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('MockEngine', () => {
  const engines: MockEngine[] = [];

  function makeEngine(options?: { fastTimers?: boolean; disableAutoReply?: boolean }) {
    const engine = new MockEngine({
      fastTimers: true,
      disableAutoReply: true,
      ...options,
    });
    engines.push(engine);
    return engine;
  }

  afterEach(() => {
    while (engines.length > 0) {
      engines.pop()?.destroy();
    }
  });

  it('bootstraps 2 isolated accounts with rich English + Arabic fixtures', async () => {
    const engine = makeEngine();
    const snapshot = await engine.getBootstrapSnapshot();

    expect(snapshot.accounts).toHaveLength(2);
    expect(snapshot.accounts.map((a) => a.id)).toEqual(['acc-personal', 'acc-work']);
    expect(snapshot.accounts[0]?.accentColor).toBe('#10B981');
    expect(snapshot.accounts[1]?.accentColor).toBe('#D4A359');

    // Akram Sherif thread has 64+ messages for virtualization
    const akramMsgs = await engine.listMessages({
      accountId: 'acc-personal',
      chatId: 'chat-akram',
    });
    expect(akramMsgs.items.length).toBeGreaterThanOrEqual(64);
    expect(akramMsgs.items.some((m) => m.dir === 'rtl')).toBe(true);
    expect(akramMsgs.items.some((m) => m.dir === 'ltr')).toBe(true);
    expect(akramMsgs.items.filter((m) => m.media?.kind === 'image').length).toBeGreaterThanOrEqual(2);
    const voiceNotes = akramMsgs.items.filter((m) => m.voiceNote);
    expect(voiceNotes.length).toBeGreaterThanOrEqual(2);
    expect(voiceNotes[0]?.voiceNote?.waveform).toHaveLength(32);
    expect(akramMsgs.items.some((m) => Boolean(m.editedAt))).toBe(true);
    expect(akramMsgs.items.some((m) => Boolean(m.replyToMessageId))).toBe(true);

    // Family group has Arabic poll and RTL thread
    const familyMsgs = await engine.listMessages({
      accountId: 'acc-personal',
      chatId: 'chat-family',
    });
    const familyPoll = familyMsgs.items.find((m) => m.poll);
    expect(familyPoll?.poll?.question).toBe('غدا الجمعة فين؟');
    expect(familyPoll?.dir).toBe('rtl');
  });

  it('enforces strict multi-account isolation across chats, messages, search, and backups', async () => {
    const engine = makeEngine();

    await expect(
      engine.getChat({ accountId: 'acc-work', chatId: 'chat-akram' }),
    ).rejects.toThrow(LannerTransportError);

    await expect(
      engine.listMessages({ accountId: 'acc-personal', chatId: 'chat-design-guild' }),
    ).rejects.toThrow(LannerTransportError);

    // Search for Work-only term in Personal returns zero hits
    const personalSearch = await engine.searchMessages({
      accountId: 'acc-personal',
      query: 'NSIS upgrade tested',
    });
    expect(personalSearch.items).toHaveLength(0);

    const workSearch = await engine.searchMessages({
      accountId: 'acc-work',
      query: 'NSIS upgrade tested',
    });
    expect(workSearch.items.length).toBeGreaterThan(0);
    expect(workSearch.items[0]?.chatId).toBe('chat-release-ops');

    // Backups are strictly scoped per account
    const personalBackups = await engine.listBackups({ accountId: 'acc-personal' });
    const workBackups = await engine.listBackups({ accountId: 'acc-work' });
    expect(personalBackups.every((b) => b.accountId === 'acc-personal')).toBe(true);
    expect(workBackups.every((b) => b.accountId === 'acc-work')).toBe(true);
  });

  it('filters and sorts chats accurately', async () => {
    const engine = makeEngine();

    const allPersonal = await engine.listChats({ accountId: 'acc-personal', filter: 'all' });
    expect(allPersonal.items.some((c) => c.id === 'chat-delivery')).toBe(false);
    // Pinned chats come first
    expect(allPersonal.items[0]?.isPinned).toBe(true);

    const archived = await engine.listChats({ accountId: 'acc-personal', filter: 'archived' });
    expect(archived.items.map((c) => c.id)).toEqual(['chat-delivery']);

    const unread = await engine.listChats({ accountId: 'acc-personal', filter: 'unread' });
    expect(unread.items.every((c) => c.unreadCount > 0)).toBe(true);

    const groups = await engine.listChats({ accountId: 'acc-personal', filter: 'groups' });
    expect(groups.items.every((c) => c.isGroup)).toBe(true);
  });

  it('sends messages with status receipt progression sending -> sent -> delivered -> read', async () => {
    const engine = makeEngine({ fastTimers: true, disableAutoReply: true });
    const events: TransportEvent[] = [];
    engine.subscribe((e) => events.push(e));

    const sent = await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-akram',
      body: 'أهلاً يا أكرم، شغال تمام!',
    });

    expect(sent.status).toBe('sending');
    expect(sent.dir).toBe('rtl');

    await wait(90);

    const statusSequence = events
      .filter(
        (e): e is Extract<TransportEvent, { type: 'message.status' }> =>
          e.type === 'message.status' && e.messageId === sent.id,
      )
      .map((e) => e.status);

    expect(statusSequence).toEqual(['sent', 'delivered', 'read']);

    // Event sequence numbers are strictly monotonic
    for (let i = 1; i < events.length; i++) {
      expect(events[i]!.seq).toBeGreaterThan(events[i - 1]!.seq);
    }
  });

  it('emits typing indicator and realistic auto-reply when enabled', async () => {
    const engine = makeEngine({ fastTimers: true, disableAutoReply: false });
    const events: TransportEvent[] = [];
    engine.subscribe((e) => events.push(e));

    await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-akram',
      body: 'Checking live reply behavior',
    });

    await wait(160);

    const typingEvents = events.filter(
      (e): e is Extract<TransportEvent, { type: 'typing.changed' }> =>
        e.type === 'typing.changed' && e.chatId === 'chat-akram',
    );
    expect(typingEvents.map((e) => e.state)).toEqual(['typing', 'online']);

    const incomingReplies = events.filter(
      (e): e is Extract<TransportEvent, { type: 'message.created' }> =>
        e.type === 'message.created' && !e.message.fromMe,
    );
    expect(incomingReplies).toHaveLength(1);
    expect(incomingReplies[0]?.message.dir).toBe('ltr');
  });

  it('supports editing, soft-deleting, reacting, starring, and voting polls', async () => {
    const engine = makeEngine();

    const created = await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      body: 'Initial draft message',
    });

    const edited = await engine.editMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      messageId: created.id,
      text: 'النسخة المعدلة بالعربي',
    });
    expect(edited.body).toBe('النسخة المعدلة بالعربي');
    expect(edited.dir).toBe('rtl');
    expect(edited.editedAt).toBeDefined();

    // Reaction add & remove
    const reacted = await engine.toggleReaction({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      messageId: created.id,
      emoji: '🔥',
    });
    expect(reacted.reactions.some((r) => r.emoji === '🔥' && r.fromMe)).toBe(true);

    const unreacted = await engine.toggleReaction({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      messageId: created.id,
      emoji: '🔥',
    });
    expect(unreacted.reactions.some((r) => r.emoji === '🔥' && r.fromMe)).toBe(false);

    // Delete tombstone
    const deleted = await engine.deleteMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      messageId: created.id,
    });
    expect(deleted.deleted).toBe(true);
    expect(deleted.body).toBe('');

    // Single-select poll voting switches selection cleanly
    const voted = await engine.votePoll({
      accountId: 'acc-personal',
      chatId: 'chat-family',
      messageId: 'msg-fam-4',
      optionId: 'opt-fam-3',
    });
    expect(voted.poll?.options.find((o) => o.id === 'opt-fam-3')?.votedByMe).toBe(true);
    expect(voted.poll?.options.find((o) => o.id === 'opt-fam-2')?.votedByMe).toBe(false);

    // Multi-select poll voting keeps prior selections
    const multiVoted = await engine.votePoll({
      accountId: 'acc-personal',
      chatId: 'chat-lanner-core',
      messageId: 'msg-core-4',
      optionId: 'opt-core-2',
    });
    expect(multiVoted.poll?.options.find((o) => o.id === 'opt-core-1')?.votedByMe).toBe(true);
    expect(multiVoted.poll?.options.find((o) => o.id === 'opt-core-2')?.votedByMe).toBe(true);
  });

  it('supports chat pin, archive, mute, and markRead updating account unread totals', async () => {
    const engine = makeEngine();

    const pinned = await engine.togglePin({
      accountId: 'acc-personal',
      chatId: 'chat-nour',
    });
    expect(pinned.isPinned).toBe(true);

    const muted = await engine.toggleMute({
      accountId: 'acc-personal',
      chatId: 'chat-nour',
    });
    expect(muted.isMuted).toBe(true);

    const beforeAccounts = await engine.listAccounts();
    const personalBefore = beforeAccounts.find((a) => a.id === 'acc-personal')!;
    expect(personalBefore.unreadTotal).toBe(6);

    await engine.markRead({ accountId: 'acc-personal', chatId: 'chat-family' });
    const afterAccounts = await engine.listAccounts();
    const personalAfter = afterAccounts.find((a) => a.id === 'acc-personal')!;
    expect(personalAfter.unreadTotal).toBe(3);

    const archived = await engine.toggleArchive({
      accountId: 'acc-personal',
      chatId: 'chat-nour',
    });
    expect(archived.isArchived).toBe(true);
  });

  it('searches English and Arabic messages accurately and lists media by category', async () => {
    const engine = makeEngine();

    const arabicHits = await engine.searchMessages({
      accountId: 'acc-personal',
      query: 'الجمعه', // normalized match for الجمعة
    });
    expect(arabicHits.items.length).toBeGreaterThan(0);
    expect(arabicHits.items[0]?.dir).toBe('rtl');

    const englishHits = await engine.searchMessages({
      accountId: 'acc-personal',
      query: 'tray sleep',
    });
    expect(englishHits.items.length).toBeGreaterThan(0);

    const media = await engine.listMedia({
      accountId: 'acc-personal',
      chatId: 'chat-akram',
      category: 'media',
    });
    expect(media.items.length).toBeGreaterThanOrEqual(2);

    const links = await engine.listMedia({
      accountId: 'acc-personal',
      chatId: 'chat-akram',
      category: 'links',
    });
    expect(links.items.length).toBeGreaterThanOrEqual(1);
    expect(links.items[0]?.url).toContain('https://');
  });

  it('creates encrypted backups with 0 -> 25 -> 60 -> 90 -> 100 progress and exports JSON/HTML', async () => {
    const engine = makeEngine();
    const progressValues: number[] = [];
    let completedId: string | null = null;

    engine.subscribe((e) => {
      if (e.type === 'backup.progress') {
        progressValues.push(e.progress);
      }
      if (e.type === 'backup.completed') {
        completedId = e.backup.id;
      }
    });

    const created = await engine.createBackup({
      accountId: 'acc-personal',
      encrypted: true,
      includesMedia: true,
      passphrase: 'correct-horse-battery-staple',
    });

    expect(progressValues).toEqual([0, 25, 60, 90, 100]);
    expect(completedId).toBe(created.id);
    expect(created.encrypted).toBe(true);
    expect(created.sha256).toHaveLength(64);

    const jsonExport = await engine.exportChat({
      accountId: 'acc-personal',
      chatId: 'chat-family',
      format: 'json',
    });
    const parsed = JSON.parse(jsonExport.exportContent) as {
      chat: { id: string };
      messages: unknown[];
    };
    expect(parsed.chat.id).toBe('chat-family');
    expect(parsed.messages.length).toBe(jsonExport.messageCount);

    const htmlExport = await engine.exportChat({
      accountId: 'acc-personal',
      chatId: 'chat-family',
      format: 'html',
    });
    expect(htmlExport.exportContent).toContain('<!doctype html>');
    expect(htmlExport.exportContent).toContain('dir="rtl"');
  });

  it('runs the signed updater flow: check -> download -> verify -> ready -> apply', async () => {
    const engine = makeEngine();
    const phases: string[] = [];

    engine.subscribe((e) => {
      if (e.type === 'update.progress') {
        phases.push(e.phase);
      }
    });

    const update = await engine.checkForUpdates();
    expect(update?.version).toBe('0.2.0-canary.4');
    expect(update?.signatureAlgorithm).toBe('Ed25519');
    expect(update?.signatureVerified).toBe(true);

    const downloaded = await engine.downloadUpdate();
    expect(downloaded.phase).toBe('ready');
    expect(downloaded.progress).toBe(100);
    expect(phases).toContain('downloading');
    expect(phases).toContain('verifying');
    expect(phases).toContain('ready');

    const applied = await engine.applyUpdate();
    expect(applied.phase).toBe('up-to-date');
    expect(applied.currentVersion).toBe('0.2.0-canary.4');
    expect(applied.availableUpdate).toBeNull();
    expect(phases).toContain('restarting');
    expect(phases[phases.length - 1]).toBe('up-to-date');
  });

  it('clears all pending timers cleanly on destroy()', async () => {
    const engine = makeEngine({ fastTimers: true, disableAutoReply: false });
    const postDestroyEvents: TransportEvent[] = [];

    await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-akram',
      body: 'Destroy before timers fire',
    });

    engine.subscribe((e) => postDestroyEvents.push(e));
    engine.destroy();

    await wait(140);
    expect(postDestroyEvents).toHaveLength(0);
  });

  it('reconciles unread counts on incoming auto-replies and on unarchiving via sendMessage', async () => {
    const engine = makeEngine({ fastTimers: true, disableAutoReply: false });
    const events: TransportEvent[] = [];
    engine.subscribe((e) => events.push(e));

    const beforeAcc = (await engine.listAccounts()).find((a) => a.id === 'acc-personal')!;
    const beforeAkram = await engine.getChat({ accountId: 'acc-personal', chatId: 'chat-akram' });

    await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-akram',
      body: 'Ping for auto-reply unread check',
    });

    await wait(160);

    const afterAkram = await engine.getChat({ accountId: 'acc-personal', chatId: 'chat-akram' });
    const afterAcc = (await engine.listAccounts()).find((a) => a.id === 'acc-personal')!;
    expect(afterAkram.unreadCount).toBe(beforeAkram.unreadCount + 1);
    expect(afterAcc.unreadTotal).toBe(beforeAcc.unreadTotal + 1);
    expect(events.some((e) => e.type === 'account.updated')).toBe(true);

    // Archive an unread chat, then unarchive by sending a message -> unreadTotal reconciles
    await engine.toggleArchive({ accountId: 'acc-personal', chatId: 'chat-family', archived: true });
    const archivedAcc = (await engine.listAccounts()).find((a) => a.id === 'acc-personal')!;
    events.length = 0;

    await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-family',
      body: 'Unarchiving family chat',
    });
    const unarchivedAcc = (await engine.listAccounts()).find((a) => a.id === 'acc-personal')!;
    expect(unarchivedAcc.unreadTotal).toBe(archivedAcc.unreadTotal + 3);
    expect(events.some((e) => e.type === 'account.updated')).toBe(true);
  });

  it('rejects in-flight delay() promises on destroy() and rejects subsequent delayed calls', async () => {
    const engine = makeEngine({ fastTimers: false, disableAutoReply: true });
    const backupPromise = engine.createBackup({ accountId: 'acc-personal' });
    const downloadPromise = engine.downloadUpdate();

    engine.destroy();

    await expect(backupPromise).rejects.toMatchObject({
      name: 'LannerTransportError',
      code: 'DISCONNECTED',
    });
    await expect(downloadPromise).rejects.toMatchObject({
      name: 'LannerTransportError',
      code: 'DISCONNECTED',
    });

    await expect(engine.createBackup({ accountId: 'acc-personal' })).rejects.toMatchObject({
      name: 'LannerTransportError',
      code: 'DISCONNECTED',
    });
  });

  it('counts consecutive URL messages accurately in mediaCount without regex lastIndex bugs', async () => {
    const engine = makeEngine();
    const before = await engine.getChat({ accountId: 'acc-personal', chatId: 'chat-youssef' });

    await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      body: 'First link https://lanner.app/one',
    });
    await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      body: 'Second link https://lanner.app/two',
    });
    await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      body: 'Third link https://lanner.app/three',
    });

    const after = await engine.getChat({ accountId: 'acc-personal', chatId: 'chat-youssef' });
    expect(after.mediaCount).toBe(before.mediaCount + 3);
  });

  it('handles diacritic-only queries, Arabic Tatweel, and vocalized Arabic snippets without splitting surrogate pairs', async () => {
    const engine = makeEngine();

    // Diacritic-only & Tatweel-only queries return empty results
    const diacriticOnly = await engine.searchMessages({
      accountId: 'acc-personal',
      query: 'ًٌٍَُِّْـ',
    });
    expect(diacriticOnly).toEqual({ items: [], tookMs: 0 });

    // Heavily vocalized Arabic + Tatweel + surrogate-pair emoji
    const vocalizedLong =
      '🚀🎉 '.repeat(25) +
      'هَـذَا نَـصٌّ عَـرَبِـيٌّ طَـوِيـلٌ جِـدّاً فِـيـهِ تَـشْـكِـيـلٌ كَـثِـيـرٌ ' +
      'لِاخْـتِـبَـارِ كَـلِـمَـةِ مُـسْـتَـقْـبَـلِ لَانَـر ' +
      '✨🔥 '.repeat(25);

    const created = await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      body: vocalizedLong,
    });

    // Search without diacritics or Tatweel finds the vocalized + Tatweel message
    const hits = await engine.searchMessages({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      query: 'مستقبل',
    });
    expect(hits.items.some((h) => h.messageId === created.id)).toBe(true);
    const hit = hits.items.find((h) => h.messageId === created.id)!;
    expect(hit.snippet).toContain('مُـسْـتَـقْـبَـلِ');

    // Verify no lone UTF-16 surrogates in snippet
    for (let i = 0; i < hit.snippet.length; i++) {
      const code = hit.snippet.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = hit.snippet.charCodeAt(i + 1);
        expect(next).toBeGreaterThanOrEqual(0xdc00);
        expect(next).toBeLessThanOrEqual(0xdfff);
        i += 1;
      } else {
        expect(code < 0xdc00 || code > 0xdfff).toBe(true);
      }
    }
  });

  it('refreshes chat metadata and emits chat.updated on starMessage, toggleReaction, and votePoll', async () => {
    const engine = makeEngine();
    const chatUpdatedEvents: Extract<TransportEvent, { type: 'chat.updated' }>[] = [];
    engine.subscribe((e) => {
      if (e.type === 'chat.updated') {
        chatUpdatedEvents.push(e);
      }
    });

    const sent = await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      body: 'Latest message for metadata test',
    });

    chatUpdatedEvents.length = 0;
    await engine.starMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      messageId: sent.id,
      starred: true,
    });
    expect(chatUpdatedEvents.some((e) => e.chat.id === 'chat-youssef' && e.chat.lastMessage?.isStarred)).toBe(true);

    chatUpdatedEvents.length = 0;
    await engine.toggleReaction({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      messageId: sent.id,
      emoji: '❤️',
    });
    expect(
      chatUpdatedEvents.some(
        (e) =>
          e.chat.id === 'chat-youssef' &&
          e.chat.lastMessage?.reactions.some((r) => r.emoji === '❤️'),
      ),
    ).toBe(true);

    const pollMsg = await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      kind: 'poll',
      body: 'Pick one',
      poll: { question: 'Pick one', options: ['Alpha', 'Beta'], multiSelect: false },
    });
    chatUpdatedEvents.length = 0;
    await engine.votePoll({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      messageId: pollMsg.id,
      optionId: pollMsg.poll!.options[0]!.id,
    });
    expect(
      chatUpdatedEvents.some(
        (e) => e.chat.id === 'chat-youssef' && e.chat.lastMessage?.poll?.totalVotes === 1,
      ),
    ).toBe(true);
  });

  it('paginates forward with afterCursor + limit and guards limit <= 0 in listChats', async () => {
    const engine = makeEngine();
    const all = await engine.listMessages({ accountId: 'acc-personal', chatId: 'chat-family' });
    expect(all.items.length).toBeGreaterThanOrEqual(5);

    const page1 = await engine.listMessages({
      accountId: 'acc-personal',
      chatId: 'chat-family',
      afterCursor: all.items[0]!.id,
      limit: 2,
    });
    expect(page1.items.map((m) => m.id)).toEqual([all.items[1]!.id, all.items[2]!.id]);
    expect(page1.nextCursor).toBe(all.items[2]!.id);
    expect(page1.prevCursor).toBeUndefined();

    const page2 = await engine.listMessages({
      accountId: 'acc-personal',
      chatId: 'chat-family',
      afterCursor: page1.nextCursor,
      limit: 2,
    });
    expect(page2.items.map((m) => m.id)).toEqual([all.items[3]!.id, all.items[4]!.id]);

    const zeroChats = await engine.listChats({ accountId: 'acc-personal', limit: 0 });
    expect(zeroChats).toEqual({ items: [], nextCursor: undefined });

    const negChats = await engine.listChats({ accountId: 'acc-personal', limit: -5 });
    expect(negChats).toEqual({ items: [], nextCursor: undefined });
  });

  it('validates poll payloads and skips receipt status timers for deleted messages', async () => {
    const engine = makeEngine({ fastTimers: true, disableAutoReply: true });

    await expect(
      engine.sendMessage({
        accountId: 'acc-personal',
        chatId: 'chat-youssef',
        kind: 'poll',
        body: 'Missing poll object',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });

    await expect(
      engine.sendMessage({
        accountId: 'acc-personal',
        chatId: 'chat-youssef',
        kind: 'poll',
        body: 'Too few options',
        poll: { question: 'Too few options', options: ['Only one'], multiSelect: false },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });

    const statusEvents: TransportEvent[] = [];
    engine.subscribe((e) => {
      if (e.type === 'message.status') {
        statusEvents.push(e);
      }
    });

    const sent = await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      body: 'Delete before receipt timers',
    });
    await engine.deleteMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      messageId: sent.id,
    });

    await wait(80);
    expect(statusEvents.filter((e) => e.type === 'message.status' && e.messageId === sent.id)).toHaveLength(0);
  });

  it('keeps fixture backup metadata accurate, respects includeMedia=false and captions in exportChat, and avoids updater flicker', async () => {
    const engine = makeEngine();

    const backups = await engine.listBackups({ accountId: 'acc-personal' });
    const bkp1 = backups.find((b) => b.id === 'bkp-personal-001');
    expect(bkp1?.includesMedia).toBe(false);
    expect(bkp1?.mediaCount).toBe(0);

    // Send a media message with empty body + caption
    await engine.sendMessage({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      kind: 'image',
      body: '',
      media: {
        kind: 'image',
        mimeType: 'image/png',
        fileName: 'caption-only.png',
        caption: 'Caption rendered when body is empty',
        sizeBytes: 1024,
      },
    });

    const htmlWithMedia = await engine.exportChat({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      format: 'html',
      includeMedia: true,
    });
    expect(htmlWithMedia.exportContent).toContain('Caption rendered when body is empty');
    expect(htmlWithMedia.exportContent).toContain('[Attachment: caption-only.png]');

    const htmlWithoutMedia = await engine.exportChat({
      accountId: 'acc-personal',
      chatId: 'chat-youssef',
      format: 'html',
      includeMedia: false,
    });
    expect(htmlWithoutMedia.exportContent).not.toContain('[Attachment:');

    const jsonWithoutMedia = await engine.exportChat({
      accountId: 'acc-personal',
      chatId: 'chat-akram',
      format: 'json',
      includeMedia: false,
    });
    const parsed = JSON.parse(jsonWithoutMedia.exportContent) as {
      includeMedia: boolean;
      messages: Array<{ media?: unknown; voiceNote?: unknown }>;
    };
    expect(parsed.includeMedia).toBe(false);
    expect(parsed.messages.every((m) => m.media === undefined && m.voiceNote === undefined)).toBe(true);

    // Ready updater phase should not revert to 'available' on checkForUpdates()
    await engine.downloadUpdate();
    const stateBefore = await engine.getUpdateState();
    expect(stateBefore.phase).toBe('ready');

    const updateEvents: TransportEvent[] = [];
    engine.subscribe((e) => updateEvents.push(e));
    await engine.checkForUpdates();
    const stateAfter = await engine.getUpdateState();
    expect(stateAfter.phase).toBe('ready');
    expect(updateEvents.some((e) => e.type === 'update.available')).toBe(false);
  });

  it('records outbound presence per account/chat without echoing typing.changed and rejects when destroyed or missing', async () => {
    const engine = makeEngine();
    const events: TransportEvent[] = [];
    engine.subscribe((e) => events.push(e));

    expect(engine.getLastOutboundPresence('acc-personal', 'chat-akram')).toBeUndefined();

    await engine.sendPresence({
      accountId: 'acc-personal',
      chatId: 'chat-akram',
      state: 'composing',
    });
    expect(engine.getLastOutboundPresence('acc-personal', 'chat-akram')).toBe('composing');

    await engine.sendPresence({
      accountId: 'acc-personal',
      chatId: 'chat-akram',
      state: 'recording',
    });
    expect(engine.getLastOutboundPresence('acc-personal', 'chat-akram')).toBe('recording');

    await engine.sendPresence({
      accountId: 'acc-work',
      chatId: 'chat-design-guild',
      state: 'paused',
    });
    expect(engine.getLastOutboundPresence('acc-work', 'chat-design-guild')).toBe('paused');
    expect(engine.getLastOutboundPresence('acc-personal', 'chat-akram')).toBe('recording');

    // Outbound presence must never echo back as inbound typing.changed
    expect(events.some((e) => e.type === 'typing.changed')).toBe(false);

    // Rejects unknown account/chat with NOT_FOUND
    await expect(
      engine.sendPresence({
        accountId: 'acc-work',
        chatId: 'chat-akram',
        state: 'composing',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // Rejects cleanly with DISCONNECTED when destroyed
    engine.destroy();
    await expect(
      engine.sendPresence({
        accountId: 'acc-personal',
        chatId: 'chat-akram',
        state: 'paused',
      }),
    ).rejects.toMatchObject({ code: 'DISCONNECTED' });
  });
});
