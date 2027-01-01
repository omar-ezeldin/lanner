import {
  ChartBar,
  Check,
  FileText,
  Music,
  Image as ImageIcon,
  Mic,
  Pause,
  Pencil,
  Play,
  Plus,
  SendHorizontal,
  Smile,
  Trash2,
  X,
} from 'lucide-react';
import { hostOf, LinkPicture } from '@/components/chat/LinkCard';
import { nextItem, withoutEmptyItem } from '@/lib/lists';
import { loadEmojiList } from '@/lib/emojiList';
import { firstLink } from '@/lib/markup';
import { AnimatePresence } from 'motion/react';
import { createElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { askedChange, keepRecording, keepUnsent, offerChange, onWaiting, takeChange, takeRecording, takeUnsent, waitingChange, waitingRound } from '@/components/composer/waiting';
import { Picker, type ClipKind } from '@/components/composer/Picker';
import { NewPoll } from '@/components/composer/NewPoll';
import { PhotoEditor } from '@/components/modals/PhotoEditor';
import { LiveMarks } from '@/components/composer/LiveMarks';
import { Caret } from '@/components/ui/Caret';
import { IconButton } from '@/components/ui/IconButton';
import { Menu, MenuItem, type MenuPoint } from '@/components/ui/Menu';
import { Swap } from '@/components/ui/Swap';
import { Once } from '@/components/ui/Once';
import { quietNow } from '@/lib/oneSound';
import { audioType } from '@/lib/audio';
import { canBeOnce, previewOf, readAttached, release, type Attached } from '@/lib/attached';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import type { DroppedFiles } from '@/lib/useFileDrop';
import { focusMessageBox, setMessageBox } from '@/lib/focus';
import { formatBytes, formatDuration } from '@/lib/format';
import { drawOnto, marksOf, type Drawing } from '@/lib/marks';
import { fileFacts, type FilePreview } from '@/lib/filePreview';
import { noteEmoji, recentEmoji } from '@/lib/recentEmoji';
import { findEmoji, findPeople, mentionsIn, typedAt, type EmojiList, pairOf } from '@/lib/suggest';
import { LIST_ID, Suggestions, optionId, type Suggestion } from '@/components/composer/Suggestions';
import { useListenBack } from '@/lib/useListenBack';
import { microphoneKnown, startRecording, whyNoMicrophone, type Recorder } from '@/lib/recorder';
import { RecordingLine } from '@/components/composer/RecordingLine';
import { useHoldSpace } from '@/lib/useHoldSpace';
import { useReadyMicrophone } from '@/lib/useReadyMicrophone';
import { messagePreview } from '@/lib/preview';
import { Pop } from '@/motion/Pop';
import { useSlidePresence } from '@/motion/useSlidePresence';
import { canEdit, canWriteIn, isLooking, chatOf, useLannerStore } from '@/store/useLannerStore';
import type { ChatParticipant, ClipChoice, LinkPreview, Mention, MessageRecord } from '@/transport';

const PRESENCE_THROTTLE_MS = 3000;
const PRESENCE_IDLE_MS = 3500;
/** It fades on the other side by itself, so a long recording says it again. */
const RECORDING_AGAIN_MS = 8000;
const MAX_INPUT_HEIGHT = 150;
const MAX_FILE_BYTES = 64 * 1024 * 1024;

const NOBODY: ChatParticipant[] = [];

/**
 * What the message box is about to do: answer, edit, send files. It has its full
 * height at once and rises from behind the box, so nothing is laid out while it
 * moves; on its way out it takes no room and sinks back behind it.
 */
function Strip({ children, under = false }: { children: ReactNode; /** Another one is over it. */ under?: boolean }) {
  const { ref, isPresent } = useSlidePresence<HTMLDivElement>('y');
  return (
    <div
      className={cn(
        'overflow-hidden',
        !under && 'rounded-t-[22px]',
        !isPresent && 'pointer-events-none absolute inset-x-0 bottom-full',
      )}
    >
      <div ref={ref} className={cn('bg-panel px-2 pt-2', !under && 'rounded-t-[22px]')}>
        {children}
      </div>
    </div>
  );
}

interface ComposerProps {
  chatId: string;
  /** Another bar has its place: messages are chosen, or nothing can be written here. */
  away?: boolean;
  onHeightChange: (height: number) => void;
  /** Brings a message into view and marks it. */
  onShowMessage: (messageId: string) => void;
  /** Files let go on a chat, for the box to take when that chat is open. */
  dropped?: DroppedFiles | null;
  onDroppedTaken?: () => void;
}

/** As many as go out in one go. */
const MOST_FILES = 10;

export function Composer({ chatId, away = false, onHeightChange, onShowMessage, dropped, onDroppedTaken }: ComposerProps) {
  const [pollOpen, setPollOpen] = useState(false);
  const composer = useLannerStore((s) => s.composer);
  const account = useLannerStore((s) => s.activeAccountId);
  const setDraft = useLannerStore((s) => s.setDraft);
  const wordsBack = useLannerStore((s) => s.wordsBack);
  const sendMessage = useLannerStore((s) => s.sendMessage);
  const setComposerMode = useLannerStore((s) => s.setComposerMode);
  const clearComposerTarget = useLannerStore((s) => s.clearComposerTarget);
  const sendPresence = useLannerStore((s) => s.sendPresence);
  const showNotice = useLannerStore((s) => s.showNotice);

  const [plusAt, setPlusAt] = useState<MenuPoint | null>(null);
  const [emojiAt, setEmojiAt] = useState<MenuPoint | null>(null);
  const [attached, setAttached] = useState<Attached[]>([]);
  /** How many there are, also between two pictures of the box. */
  const attachedNow = useRef(0);
  useEffect(() => {
    attachedNow.current = attached.length;
  }, [attached]);
  /** The attached photo that is being drawn on. */
  const [editing, setEditing] = useState<number | null>(null);
  const [recordingMs, setRecordingMs] = useState(0);
  /** The recording: running while Space is held, running by a click, or finished and waiting to be sent. */
  const [take, setTake] = useState<'held' | 'running' | 'paused'>('running');
  /** The recording can be listened to only once. */
  const [voiceOnce, setVoiceOnce] = useState(false);
  const onceRef = useRef(false);
  useEffect(() => {
    onceRef.current = voiceOnce;
  });
  // What belongs to one chat never goes into the next: a poll that is being written, and who was named
  useEffect(() => {
    setPollOpen(false);
    picked.current = [];
  }, [chatId]);
  const recordingRef = useRef<HTMLDivElement>(null);
  /** Recordings this box doesn't look after any more: on their way, or kept for later. */
  const letGoOff = useRef(new WeakSet<Recorder>());
  /** Where the recording was begun. It belongs there, whatever is open by the time it ends. */
  const madeIn = useRef<{ accountId: string; chatId: string; answering: MessageRecord | null } | null>(null);
  /** The chats something is just leaving from. */
  const sendingText = useRef(new Set<string>());
  const sendingFiles = useRef(new Set<string>());
  const previews = useRef(new Map<number, Promise<FilePreview | null>>());
  /** Empty while the browser asks for the microphone. */
  const [recorder, setRecorder] = useState<Recorder | null>(null);
  const letGoEarly = useRef(false);
  /** Counts the starts, so a late yes to the microphone doesn't start an old one. */
  const asked = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastClipAt = useRef(0);
  const closePlus = useCallback(() => setPlusAt(null), []);
  const closeEmoji = useCallback(() => setEmojiAt(null), []);

  const lastPresenceStateRef = useRef<'composing' | 'recording' | 'paused'>('paused');
  const lastComposingSentAtRef = useRef(0);
  const idlePauseTimerRef = useRef<number | null>(null);
  const activePresenceChatRef = useRef(chatId);

  const clearIdleTimer = () => {
    if (idlePauseTimerRef.current !== null) {
      window.clearTimeout(idlePauseTimerRef.current);
      idlePauseTimerRef.current = null;
    }
  };

  const emitPaused = (targetChatId: string) => {
    clearIdleTimer();
    if (lastPresenceStateRef.current !== 'paused') {
      lastPresenceStateRef.current = 'paused';
      lastComposingSentAtRef.current = 0;
      void sendPresence(targetChatId, 'paused');
    }
  };

  const emitComposingThrottled = (targetChatId: string) => {
    const now = Date.now();
    if (
      lastPresenceStateRef.current !== 'composing' ||
      now - lastComposingSentAtRef.current >= PRESENCE_THROTTLE_MS
    ) {
      lastPresenceStateRef.current = 'composing';
      lastComposingSentAtRef.current = now;
      void sendPresence(targetChatId, 'composing');
    }
    clearIdleTimer();
    idlePauseTimerRef.current = window.setTimeout(() => {
      emitPaused(targetChatId);
    }, PRESENCE_IDLE_MS);
  };

  const draft = composer.draftByChat[chatId] ?? '';
  const target = composer.targetMessage;
  const isEditing = composer.mode === 'edit' && target !== null;
  // A voice message can be the answer too
  const isReplying = (composer.mode === 'reply' || composer.mode === 'voice') && target !== null;
  const isRecording = composer.mode === 'voice';
  const canSend = draft.trim().length > 0 || attached.length > 0;
  // What the first link in it is about, with a way to send it without
  const typedLink = attached.length > 0 || isEditing || isRecording ? null : firstLink(draft);
  const [links, setLinks] = useState<Record<string, LinkPreview | null>>({});
  const [plainLink, setPlainLink] = useState<string | null>(null);
  const linkUrl = typedLink && typedLink !== plainLink ? typedLink : undefined;
  const link = linkUrl ? links[linkUrl] : undefined;
  useEffect(() => {
    if (!linkUrl || linkUrl in links) return;
    let here = true;
    // Not for every letter of an address
    const wait = window.setTimeout(() => {
      void useLannerStore.getState().linkPreview(linkUrl).then((found) => here && setLinks((all) => ({ ...all, [linkUrl]: found })));
    }, 400);
    return () => {
      here = false;
      window.clearTimeout(wait);
    };
  }, [linkUrl, links]);
  const targetOpen = isReplying || isEditing;
  const stripOpen = targetOpen || Boolean(link) || attached.length > 0;

  // Reported before the paint, so the messages move in the same frame
  useLayoutEffect(() => {
    const input = textareaRef.current;
    if (input) {
      // Surely higher than the most. Finding out would lay all of it out twice for every letter
      const full = draft.length > 5000;
      if (!full) input.style.height = 'auto';
      input.style.height = `${full ? MAX_INPUT_HEIGHT : Math.min(input.scrollHeight, MAX_INPUT_HEIGHT)}px`;
    }
    const el = containerRef.current;
    if (el) onHeightChange(Math.ceil(el.getBoundingClientRect().height));
  }, [chatId, draft, isRecording, onHeightChange, stripOpen]);

  // Everything else that changes it, via ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const report = (h: number) => onHeightChange(Math.ceil(h));
    report(el.getBoundingClientRect().height);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const h = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
      report(h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [onHeightChange]);

  // Open a chat, answer, edit, stop recording: the cursor is in the box
  useEffect(() => {
    if (!isRecording) focusMessageBox();
    // Here Enter sends and Esc throws away
    else recordingRef.current?.focus({ preventScroll: true });
  }, [chatId, isRecording, target?.id]);

  // Sent, or another chat: the side somebody chose was for that text (lib/textSide)
  const nothingWritten = draft === '';
  useLayoutEffect(() => {
    if (textareaRef.current) textareaRef.current.dir = 'auto';
  }, [nothingWritten, chatId]);

  // One Enter can't mean both: the files stay, the change waits
  const both = isEditing && attached.length > 0;
  useEffect(() => {
    if (!both) return;
    clearComposerTarget();
    showNotice('Send or remove the files first, then edit');
  }, [both, clearComposerTarget, showNotice]);

  // Editing starts at the end of the text
  useEffect(() => {
    const input = textareaRef.current;
    if (isEditing && input) input.setSelectionRange(input.value.length, input.value.length);
  }, [isEditing, target?.id]);

  /** Not sent, and its chat isn't open any more. */
  const keep = (one: Recorder) => {
    if (letGoOff.current.has(one)) return;
    letGoOff.current.add(one);
    if (madeIn.current) keepRecording({ recorder: one, once: onceRef.current, ...madeIn.current });
    else one.cancel();
  };

  useEffect(() => {
    const before = activePresenceChatRef.current;
    if (before !== chatId) {
      emitPaused(before);
      activePresenceChatRef.current = chatId;
      // A recording belongs to the chat it was made in: never sent to the next one
      if (isRecording) {
        // On its way already: `sendVoice` says so if it fails
        if (recorder) keep(recorder);
        clearComposerTarget();
      }
      setAttached((files) => {
        for (const f of files) release(f);
        return files.length > 0 ? [] : files;
      });
      attachedNow.current = 0;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  useEffect(() => {
    return () => {
      clearIdleTimer();
      if (lastPresenceStateRef.current !== 'paused') {
        lastPresenceStateRef.current = 'paused';
        void sendPresence(activePresenceChatRef.current, 'paused');
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Voice recording elapsed clock + outbound recording presence signal
  useEffect(() => {
    if (!isRecording) {
      if (lastPresenceStateRef.current === 'recording') emitPaused(chatId);
      return;
    }
    if (take === 'paused') {
      emitPaused(chatId);
      return;
    }
    clearIdleTimer();
    lastPresenceStateRef.current = 'recording';
    void sendPresence(chatId, 'recording');
    // Not from behind other windows: it would show them as online
    const again = window.setInterval(() => {
      if (isLooking()) void sendPresence(chatId, 'recording');
    }, RECORDING_AGAIN_MS);
    return () => window.clearInterval(again);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecording, take === 'paused', chatId]);

  const recorderRef = useRef(recorder);
  useEffect(() => {
    recorderRef.current = recorder;
  });
  // What it answers can change while it runs; kept for later, it goes along
  useEffect(() => {
    if (isRecording && madeIn.current?.chatId === chatId && madeIn.current.accountId === account) madeIn.current.answering = target ?? null;
  }, [account, chatId, isRecording, target]);
  // Thrown away, another chat, or sent: the microphone is never left on
  useEffect(() => {
    if (isRecording) return;
    asked.current += 1;
    setTake('running');
    setVoiceOnce(false);
    const one = recorderRef.current;
    const now = useLannerStore.getState();
    const there = madeIn.current?.accountId === now.activeAccountId && madeIn.current?.chatId === now.activeChatId;
    if (one && !letGoOff.current.has(one)) {
      if (there) one.cancel();
      else keep(one);
    }
    setRecorder(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecording]);
  // The box goes away while the next chat is read for the first time: that is leaving, not throwing away
  useEffect(
    () => () => {
      asked.current += 1;
      if (recorderRef.current) keep(recorderRef.current);
      recorderRef.current = null;
      const now = useLannerStore.getState();
      if (now.composer.mode === 'voice') now.clearComposerTarget();
      early.current?.drop();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const waiting = useSyncExternalStore(onWaiting, waitingRound);
  // Its Undo was pressed. After the effect above, which empties the box
  useEffect(() => {
    const back = takeRecording(account, chatId);
    if (!back) return;
    letGoOff.current.delete(back.recorder);
    madeIn.current = { accountId: back.accountId, chatId, answering: back.answering };
    setRecorder(back.recorder);
    setTake('paused');
    setVoiceOnce(back.once ?? false);
    setComposerMode('voice', back.answering);
  }, [account, chatId, setComposerMode, waiting]);

  useReadyMicrophone(useLannerStore((s) => s.micReady) && canWriteIn(chatId));
  // Begun with the press of Space, before it is known whether it is held: the microphone takes its time
  const early = useRef<{ starting: Promise<Recorder>; drop: () => void } | null>(null);
  const beginEarly = () => {
    if (!microphoneKnown()) return;
    const off = new AbortController();
    const starting = startRecording(off.signal);
    const drop = () => {
      off.abort();
      starting.then((r) => r.cancel(), () => {});
      early.current = null;
    };
    starting.catch(() => {}); // told by `record`, if it comes to that
    early.current = { starting, drop };
  };

  const record = (how: 'held' | 'running') => {
    const answering = isReplying ? target : null;
    const turn = (asked.current += 1);
    letGoEarly.current = false;
    madeIn.current = account ? { accountId: account, chatId, answering } : null;
    setTake(how);
    setComposerMode('voice', answering);
    useLannerStore.getState().pauseVoiceNote();
    quietNow();
    const starting = early.current?.starting ?? startRecording();
    early.current = null;
    starting.then(
      (started) => {
        if (asked.current !== turn) return started.cancel();
        letGoOff.current.delete(started);
        if (!letGoEarly.current) return setRecorder(started);
        // Space was let go before the microphone was there
        started.cancel();
        setComposerMode('idle');
        if (answering) setComposerMode('reply', answering);
        showNotice('The microphone is ready. Hold Space while you talk.');
      },
      (error: unknown) => {
        if (asked.current !== turn) return;
        setComposerMode('idle');
        if (answering) setComposerMode('reply', answering);
        showNotice(whyNoMicrophone(error));
      },
    );
  };
  const letGoOf = (one: Recorder) =>
    void one.letGo().then((paused) => {
      if (paused && recorderRef.current === one) setTake('paused');
    });
  const holdSpace = useHoldSpace(
    () => record('held'),
    () => {
      if (!recorderRef.current) letGoEarly.current = true;
      else if (useLannerStore.getState().composer.mode === 'voice') {
        letGoOf(recorderRef.current);
      }
    },
    { onDown: beginEarly, onDrop: () => early.current?.drop() },
  );
  const pause = () => {
    recorder?.pause();
    setTake('paused');
  };
  const cantListen = useCallback(() => showNotice('Couldn’t play the recording. It is still here.'), [showNotice]);
  const listen = useListenBack(recorder, isRecording && take === 'paused', cantListen);
  // Two sounds at once, or one into a call
  const otherSound = useLannerStore((s) => s.call !== null || s.voicePlayback.isPlaying);
  const { stop: stopListening } = listen;
  useEffect(() => {
    if (otherSound) stopListening();
  }, [otherSound, stopListening]);
  // The clock; it stops with the recording
  useEffect(() => {
    const show = () => {
      const heard = take === 'paused' ? listen.place() : 0;
      setRecordingMs((recorder?.time() ?? 0) * (heard > 0 ? heard : 1));
    };
    show();
    if (!recorder) return;
    const id = window.setInterval(show, 200);
    return () => window.clearInterval(id);
  }, [listen, recorder, take]);

  const goOn = (how: 'held' | 'running') => {
    if (!recorder) return;
    setTake(how);
    recorder.resume().catch((error: unknown) => {
      setTake('paused');
      showNotice(whyNoMicrophone(error));
    });
  };
  // While it is paused: held it records again, tapped it goes on by itself
  const holdAgain = useHoldSpace(
    () => {},
    () => recorder && letGoOf(recorder),
    { onDown: () => goOn('held'), onTap: () => setTake((now) => (now === 'held' ? 'running' : now)), onDrop: () => pause() },
  );

  // Up in an empty box edits your last message; Up again goes further back, Down
  // comes forward and then out. A changed text stays put: the arrows move the
  // caret there, as usual.
  const stepThroughOwnMessages = (step: -1 | 1): boolean => {
    const editing = isEditing ? target : null;
    if (editing ? draft !== editing.body : composer.mode !== 'idle' || draft || attached.length > 0) {
      return false;
    }
    if (!editing && step === 1) return false;
    const own = (useLannerStore.getState().messagesByChat[chatId] ?? []).filter(
      canEdit,
    );
    const at = editing ? own.findIndex((m) => m.id === editing.id) : own.length;
    if (at === -1) return false;
    const next = own[at + step];
    if (next) {
      setComposerMode('edit', next);
      onShowMessage(next.id);
    } else if (step === 1) {
      clearComposerTarget();
    }
    return true;
  };

  // Shift+Up in an empty box answers the newest message, whoever wrote it. The
  // arrows then choose an older or a newer one until something is typed.
  const stepThroughReplies = (step: -1 | 1): boolean => {
    const answering = composer.mode === 'reply' ? target : null;
    if ((!answering && composer.mode !== 'idle') || draft || attached.length > 0 || !canWriteIn(chatId)) return false;
    if (!answering && step === 1) return false;
    const all = (useLannerStore.getState().messagesByChat[chatId] ?? []).filter((m) => m.kind !== 'system' && !m.deleted);
    const at = answering ? all.findIndex((m) => m.id === answering.id) : all.length;
    if (at === -1) return false;
    const next = all[at + step];
    if (next) {
      setComposerMode('reply', next);
      onShowMessage(next.id);
    } else if (step === 1) {
      clearComposerTarget();
    }
    return true;
  };

  const addFiles = useCallback(
    async (list: Iterable<File> | null | undefined, asFile = false) => {
      const files = [...(list ?? [])];
      if (files.length === 0) return;
      if (!canWriteIn(chatId)) {
        showNotice('Nothing can be sent in this chat');
        return;
      }
      const small = files.filter((f) => f.size <= MAX_FILE_BYTES);
      if (small.length < files.length) {
        showNotice(`Too large to send: the limit is ${formatBytes(MAX_FILE_BYTES)}`);
      }
      if (useLannerStore.getState().composer.mode === 'edit') clearComposerTarget();
      const read = await Promise.all(small.map((f) => readAttached(f, asFile)));
      // Another chat was opened while they were read
      if (useLannerStore.getState().activeChatId !== chatId) return;
      // One more beside those that can be opened once is meant the same way
      const room = Math.max(0, MOST_FILES - attachedNow.current);
      const over = read.slice(room);
      if (over.length > 0) {
        over.forEach(release);
        showNotice(`${MOST_FILES} files at once: ${over.length} ${over.length === 1 ? 'was' : 'were'} left out`);
      }
      const added = read.slice(0, room);
      attachedNow.current += added.length;
      setAttached((now) => {
        const once = now.some((f) => f.once);
        return [...now, ...added.map((f) => ({ ...f, once: once && canBeOnce(f) }))];
      });
      focusMessageBox();
      // The file is there at once, its first page follows
      for (const one of added) {
        if (one.kind !== 'document') continue;
        const drawn = previewOf(one).then((preview) => {
          if (preview) setAttached((now) => now.map((f) => (f.id === one.id ? { ...f, ...preview } : f)));
          return preview;
        });
        previews.current.set(one.id, drawn);
      }
    },
    [chatId, clearComposerTarget, showNotice],
  );

  // After the effect above that empties the box for another chat
  useEffect(() => {
    if (dropped?.chatId !== chatId) return;
    onDroppedTaken?.();
    void addFiles(dropped.files);
  }, [addFiles, chatId, dropped, onDroppedTaken]);

  const mentioned = (text: string) => (people.length ? mentionsIn(text, people, picked.current, !isGroup) : undefined);

  const sameAccountNow = (id: string) => useLannerStore.getState().activeAccountId === id;
  /** A change that wasn't made is still a change: as a draft, Enter would send it as a new message. */
  const changeAgain = (message: MessageRecord, text: string) => {
    setComposerMode('edit', message);
    setDraft(chatId, text);
  };
  // What waits for this chat comes in when it is opened, when something is added, and when there is room again. Never into
  // a change that is being made, and a change only when the chat is opened or its button was pressed.
  // After the effect that empties the box for another chat
  const lastTaken = useRef('');
  useEffect(() => {
    if (!account) return;
    if (composer.mode === 'edit') {
      const other = askedChange(account, chatId);
      if (other) offerChange(account, chatId, other, 'Finish this change first');
      return;
    }
    const opened = lastTaken.current !== `${account} ${chatId}`;
    lastTaken.current = `${account} ${chatId}`;
    const pressed = askedChange(account, chatId);
    const back = takeUnsent(account, chatId, MOST_FILES - attachedNow.current);
    if (back?.text) wordsBack(chatId, back.text);
    if (back && back.files.length > 0) {
      attachedNow.current += back.files.length;
      setAttached((is) => [...back.files, ...is]);
    }
    const change = pressed ?? (opened ? waitingChange(account, chatId) : undefined);
    if (!change) return;
    if (composer.mode === 'voice' || attachedNow.current > 0) {
      offerChange(account, chatId, change, pressed ? 'Finish what’s in the box first' : 'A change to a message wasn’t made');
      return;
    }
    const again = takeChange(account, chatId, change);
    if (again) changeAgain(again.message, again.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, chatId, waiting, composer.mode, attached.length]);

  const submit = async () => {
    // Asked again: a second press can come before this was drawn anew
    const inBox = () => useLannerStore.getState().composer.draftByChat[chatId] ?? '';
    const text = withoutEmptyItem(inBox()).trim();
    if (!text && attached.length === 0) return;
    if (!canSend || (isEditing && !text) || sendingText.current.has(chatId)) return;
    // The same thing never twice, but words needn't wait for a large file that is handed over
    if (sendingFiles.current.has(chatId) && (attached.length > 0 || isEditing)) return;
    emitPaused(chatId);
    focusMessageBox();
    let files = attached;
    // All of it belongs to this account, this chat and what stands in the box now, also when another chat is opened meanwhile
    const accountId = useLannerStore.getState().activeAccountId ?? undefined;
    const from = { mode: composer.mode, targetMessage: composer.targetMessage };
    const names = mentioned(text);
    let gone = 0;
    try {
      if (files.length === 0) {
        const url = firstLink(text);
        const linked = isEditing || url === plainLink || !url ? {} : { linkUrl: url, link: links[url] ?? undefined };
        const sent = sendMessage(text, { mentions: names, ...linked });
        setPlainLink(null);
        // A change to an old message stays in the box until it is made: once is enough
        if (withoutEmptyItem(inBox()).trim() === text) sendingText.current.add(chatId);
        await sent;
        return;
      }
      setAttached([]);
      attachedNow.current = 0;
      setDraft(chatId, '');
      setEditing(null);
      // An offer to bring a drawing back is too late now
      useLannerStore.getState().hideNotice();
      // The text goes with the first one, as its caption
      // Sent before the first page was drawn: a moment for it, then without
      sendingFiles.current.add(chatId);
      files = await Promise.all(
        files.map(async (f) => {
          const drawn = previews.current.get(f.id);
          previews.current.delete(f.id);
          if (!drawn || f.thumbUrl) return f;
          const late = new Promise<null>((give) => window.setTimeout(() => give(null), 2500));
          return { ...f, ...(await Promise.race([drawn, late])) };
        }),
      );
      for (const [i, { file, url, kind, thumbUrl, durationMs, pageCount, width, height, once }] of files.entries()) {
        const caption = i === 0 ? text : '';
        await sendMessage(caption, {
          kind,
          accountId,
          chatId,
          // The first one is the answer
          from: i === 0 ? from : { mode: 'idle', targetMessage: null },
          keepDraft: true, // what is typed meanwhile
          viewOnce: once || undefined,
          mentions: i === 0 ? names : undefined,
          media: {
            kind,
            mimeType: (kind === 'audio' && audioType(file.type, file.name)) || file.type || 'application/octet-stream',
            fileName: file.name,
            caption: caption || undefined,
            sizeBytes: file.size,
            width: width || undefined,
            height: height || undefined,
            durationMs,
            pageCount,
            thumbUrl: kind === 'image' ? url : thumbUrl,
            fullUrl: url,
          },
        });
        gone = i + 1;
      }
    } catch {
      // Only what didn't go out comes back, and only into its own chat
      const left = files.slice(gone);
      const words = gone === 0 ? text : '';
      const now = useLannerStore.getState();
      const here = now.activeAccountId === accountId && now.activeChatId === chatId;
      const { mode, targetMessage } = now.composer;
      if (!accountId) return;
      if (from.mode === 'edit' && from.targetMessage) {
        if (here && mode === 'edit' && targetMessage?.id === from.targetMessage.id) {
          // Begun again since, and nothing written yet: the box shows the old text
          const back = inBox().trim() === from.targetMessage.body.trim();
          if (back) setDraft(chatId, text);
          showNotice(`Couldn’t change it. Your text is ${back ? 'back' : 'still'} in the box.`);
          return;
        }
        keepUnsent(accountId, chatId, { changes: [{ message: from.targetMessage, text }] });
        if (sameAccountNow(accountId)) offerChange(accountId, chatId, from.targetMessage.id, here ? 'Couldn’t change the message' : 'A message in another chat wasn’t changed');
        else showNotice('A message wasn’t changed. Your text is waiting in the box of its chat.');
        return;
      }
      // The text can go back at once, as a draft; another account's drafts are not at hand
      const sameAccount = now.activeAccountId === accountId;
      if (sameAccount && words) wordsBack(chatId, words);
      if (left.length > 0 || !sameAccount) keepUnsent(accountId, chatId, { files: left, text: sameAccount ? '' : words });
      showNotice(
        !here ? 'Something wasn’t sent. It’s waiting in the box of its chat.'
        : mode === 'edit' ? 'Couldn’t send it. It’s back in the box after this change.'
        : 'Couldn’t send it. Your message is still in the box.',
      );
    } finally {
      (files.length > 0 ? sendingFiles : sendingText).current.delete(chatId);
    }
  };

  const sendVoice = async () => {
    const accountId = useLannerStore.getState().activeAccountId;
    if (!recorder || !accountId || letGoOff.current.has(recorder)) return;
    // From here on nobody else ends it. If it fails, the recording is still there
    letGoOff.current.add(recorder);
    setTake('paused');
    const from = { mode: composer.mode, targetMessage: composer.targetMessage };
    try {
      const { url, mimeType, durationMs, waveform } = await recorder.stop();
      await sendMessage('', {
        kind: 'voice',
        accountId,
        chatId,
        from,
        replyToMessageId: target?.id,
        voiceNote: { url, mimeType, durationMs, waveform, listened: false },
        viewOnce: voiceOnce || undefined,
        // By now another one may be recorded, or something typed
        stillThere: () => recorderRef.current === recorder,
        keepDraft: true,
      });
    } catch {
      const now = useLannerStore.getState();
      const here = now.activeAccountId === accountId && now.activeChatId === chatId && now.composer.mode === 'voice' && recorderRef.current === recorder;
      if (!here) return keepRecording({ recorder, accountId, chatId, answering: from.targetMessage, once: voiceOnce });
      letGoOff.current.delete(recorder);
      showNotice('Couldn’t send it. Your recording is still here.');
    }
  };

  /** Goes out at once. What is typed stays in the box. */
  const sendClip = async (kind: ClipKind, clip: ClipChoice) => {
    // The second half of a double click, while the picker goes away
    if (Date.now() - lastClipAt.current < 500) return;
    lastClipAt.current = Date.now();
    closeEmoji();
    focusMessageBox();
    if (isEditing) clearComposerTarget();
    const sticker = kind === 'sticker';
    try {
      await sendMessage('', {
        kind: sticker ? 'sticker' : 'video',
        media: {
          kind: sticker ? 'sticker' : 'video',
          gif: sticker ? undefined : true,
          mimeType: clip.mimeType,
          caption: clip.label,
          sizeBytes: clip.sizeBytes,
          width: clip.width,
          height: clip.height,
          durationMs: clip.durationMs,
          thumbUrl: clip.thumbUrl,
          soundUrl: clip.soundUrl,
          fullUrl: clip.url,
        },
        keepDraft: true,
      });
    } catch {
      showNotice(`Couldn’t send the ${sticker ? 'sticker' : 'GIF'}. Try again.`);
    }
  };

  const insert = (emoji: string) => {
    const input = textareaRef.current;
    const from = input?.selectionStart ?? draft.length;
    const to = input?.selectionEnd ?? draft.length;
    setDraft(chatId, draft.slice(0, from) + emoji + draft.slice(to));
    requestAnimationFrame(() => {
      focusMessageBox();
      input?.setSelectionRange(from + emoji.length, from + emoji.length);
    });
  };

  const finishEditing = async (item: Attached, drawing: Drawing) => {
    const marks = marksOf(drawing);
    const clean = item.original ?? { file: item.file, url: item.url };
    try {
      const file = marks.length > 0 ? await drawOnto(clean.file, clean.url, marks) : clean.file;
      const url = marks.length > 0 ? URL.createObjectURL(file) : clean.url;
      if (item.original && item.url !== url) URL.revokeObjectURL(item.url);
      const done: Attached = { ...item, file, url, drawing, original: marks.length > 0 ? clean : undefined };
      setAttached((now) => now.map((a) => (a.id === item.id ? done : a)));
      // The new picture is there before the large one lands on it
      await new Promise(requestAnimationFrame);
      setEditing(null);
      focusMessageBox();
    } catch {
      showNotice('This photo is too large to draw on. It is unchanged.');
    }
  };

  // What is typed at the cursor, and what the list offers for it
  const [cursor, setCursor] = useState(0);
  const [choice, setChoice] = useState(0);
  const [emojiList, setEmojiList] = useState<EmojiList | null>(null);
  /** Shut with Esc: it stays shut for that `@` or `:`. */
  const [shut, setShut] = useState<number | null>(null);
  const picked = useRef<Mention[]>([]);
  const members = useLannerStore((s) => s.chatDetailsById[chatId]?.participants) ?? NOBODY;
  const chat = useLannerStore((s) => chatOf(s, chatId));
  const isGroup = chat?.isGroup ?? false;
  const me = useLannerStore((s) => s.accounts.find((a) => a.id === s.activeAccountId)?.displayName ?? '');
  const people = useMemo(() => (isGroup || !chat ? members : pairOf(chat, me)), [chat, isGroup, me, members]);
  const typed = isRecording || cursor > draft.length ? null : typedAt(draft, cursor);
  const wantsEmoji = typed?.kind === 'emoji';
  useEffect(() => {
    if (!wantsEmoji || emojiList) return;
    loadEmojiList().then(setEmojiList, () => {});
  }, [emojiList, wantsEmoji]);
  const typedKey = typed && typed.start !== shut ? `${typed.kind}:${typed.query}` : null;
  const suggestions = useMemo((): Suggestion[] => {
    if (!typedKey) return [];
    const [kind] = typedKey.split(':', 1);
    const query = typedKey.slice(kind!.length + 1);
    if (kind === 'emoji') {
      return findEmoji(emojiList ?? [], query, recentEmoji()).map((hit) => ({ kind: 'emoji', ...hit }));
    }
    const wrote = (useLannerStore.getState().messagesByChat[chatId] ?? []).map((m) => m.senderId).reverse();
    return findPeople(people, query, [...new Set(wrote)], !isGroup).map((m) => ({ kind: 'mention', ...m }));
  }, [chatId, emojiList, isGroup, people, typedKey]);
  const [suggestedFor, setSuggestedFor] = useState(typedKey);
  if (suggestedFor !== typedKey) {
    setSuggestedFor(typedKey);
    // After ":" or ":D" Enter still sends: an emoji is chosen by its name or with the arrows
    setChoice(typed?.kind === 'emoji' && typed.query.length < 2 ? -1 : 0);
  }
  if (shut !== null && typed?.start !== shut) setShut(null);
  const suggesting = suggestions.length > 0;

  const complete = (item: Suggestion) => {
    const input = textareaRef.current;
    if (!typed || !input) return;
    const text = item.kind === 'emoji' ? `${item.emoji} ` : `@${item.name} `;
    if (item.kind === 'emoji') noteEmoji(item.emoji);
    else picked.current = [{ id: item.id, name: item.name }, ...picked.current.filter((m) => m.id !== item.id)];
    // A space that is already there isn't doubled
    const end = draft[cursor] === ' ' ? cursor + 1 : cursor;
    input.focus({ preventScroll: true });
    input.setSelectionRange(typed.start, end);
    // Like typing it: Ctrl Z takes it back
    if (document.execCommand?.('insertText', false, text)) return;
    setDraft(chatId, draft.slice(0, typed.start) + text + draft.slice(end));
    setCursor(typed.start + text.length);
  };

  /** Shift+Enter in a list. Put in as if it was typed: Ctrl Z takes it back in one go. */
  const continueList = (input: HTMLTextAreaElement): boolean => {
    const next = nextItem(draft, input.selectionStart, input.selectionEnd);
    if (!next) return false;
    input.setSelectionRange(next.from, next.to);
    const typed = next.text ? document.execCommand?.('insertText', false, next.text) : next.from === next.to || document.execCommand?.('delete');
    if (!typed) setDraft(chatId, draft.slice(0, next.from) + next.text + draft.slice(next.to));
    requestAnimationFrame(() => input.setSelectionRange(next.cursor, next.cursor));
    if (typed) input.setSelectionRange(next.cursor, next.cursor);
    setCursor(next.cursor);
    return true;
  };

  /** One layer per press. True when there was one. */
  const closeOne = (): boolean => {
    if (isRecording && listen.playing) listen.stop();
    else if (isRecording) {
      emitPaused(chatId);
      clearComposerTarget();
    } else if (attached.length > 0) {
      for (const f of attached) release(f);
      setAttached([]);
    } else if (isReplying || isEditing) clearComposerTarget();
    else return false;
    return true;
  };

  const above = (el: Element): MenuPoint => {
    const box = el.getBoundingClientRect();
    return { x: box.left, y: box.top - 10 };
  };

  return (
    <div
      ref={containerRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && closeOne()) {
          e.preventDefault();
          e.stopPropagation();
          e.nativeEvent.stopImmediatePropagation();
        }
      }}
      className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center px-3 pt-2 pb-3"
    >
      <div
        data-flip="box"
        inert={away}
        className="travel pointer-events-auto relative w-full max-w-[1000px]"
        style={{ transform: away ? 'translateY(40px)' : undefined, opacity: away ? 0 : 1 }}
      >
        <AnimatePresence>
          {suggesting && (
            <Pop
              key="suggestions"
              away="translateY(10px)"
              // Where the text is written
              className={cn(getBidiProps(draft).dir === 'rtl' ? 'right-0' : 'left-0', 'absolute bottom-full z-10 mb-2 w-80 max-w-full overflow-hidden rounded-2xl bg-raised shadow-(--c-shadow)')}
            >
              <Suggestions items={suggestions} at={choice} people={people} onHover={setChoice} onPick={complete} />
            </Pop>
          )}
        </AnimatePresence>
        <AnimatePresence initial={false}>
          {attached.length > 0 && (
            <Strip key="files">
              <Files
                files={attached}
                onEdit={setEditing}
                onRemove={(i) => {
                  release(attached[i]!);
                  setAttached(attached.filter((_, k) => k !== i));
                  focusMessageBox();
                }}
              />
              {attached.some(canBeOnce) && (
                <button
                  type="button"
                  aria-pressed={attached.some((f) => f.once)}
                  onClick={() => {
                    const once = !attached.some((f) => f.once);
                    setAttached(attached.map((f) => ({ ...f, once: once && canBeOnce(f) })));
                    focusMessageBox();
                  }}
                  className={cn(
                    'press focus-ring-in mt-1 flex h-8 items-center gap-1.5 rounded-full ps-2 pe-3 text-[13px] font-semibold',
                    attached.some((f) => f.once) ? 'bg-green text-green-ink' : 'bg-inset text-ink2 hover:text-ink',
                  )}
                >
                  <Once size={18} />
                  View once
                </button>
              )}
            </Strip>
          )}
          {target && (isReplying || isEditing) && attached.length === 0 && (
            <Strip key="target">
              <div className="flex items-center gap-2 rounded-[14px] bg-inset ps-3 pe-1.5">
                <div className="min-w-0 flex-1 py-1.5">
                  <p className="text-[12px] font-semibold text-green-text">
                    {isEditing
                      ? 'Edit message'
                      : `Reply to ${target.fromMe ? 'yourself' : (target.senderName ?? 'this message')}`}
                  </p>
                  <bdi
                    lang={getBidiProps(messagePreview(target)).lang}
                    className="block truncate text-left text-[14px] leading-5 text-ink2"
                  >
                    {messagePreview(target)}
                  </bdi>
                </div>
                <IconButton
                  label={isEditing ? 'Stop editing' : 'Cancel reply'}
                  size={32}
                  onClick={() => {
                    if (isRecording) return setComposerMode('voice');
                    clearComposerTarget();
                    focusMessageBox();
                  }}
                >
                  <X size={18} strokeWidth={1.75} aria-hidden="true" />
                </IconButton>
              </div>
            </Strip>
          )}
          {link && (
            <Strip key="link" under={targetOpen}>
              <div className="flex h-16 items-center gap-3 overflow-hidden rounded-[14px] bg-inset pe-1.5">
                {(link.thumbUrl || link.fullUrl) && (
                  <span className="relative h-full w-[88px] shrink-0 overflow-hidden">
                    <LinkPicture key={link.url} link={link} mark={28} />
                  </span>
                )}
                <div className={cn('min-w-0 flex-1', !link.thumbUrl && 'ps-3')}>
                  <bdi lang={getBidiProps(link.title ?? '').lang} className="block truncate text-left text-[14px] leading-5 font-semibold">
                    {link.title || hostOf(link.url)}
                  </bdi>
                  <span dir="ltr" className="block truncate text-left text-[13px] leading-[18px] text-ink2">
                    {hostOf(link.url)}
                  </span>
                </div>
                <IconButton
                  label="Send without preview"
                  size={32}
                  onClick={() => {
                    setPlainLink(link.url);
                    focusMessageBox();
                  }}
                >
                  <X size={18} strokeWidth={1.75} aria-hidden="true" />
                </IconButton>
              </div>
            </Strip>
          )}
        </AnimatePresence>

        <div
          className={cn(
            'relative overflow-hidden bg-panel',
            stripOpen ? 'rounded-b-[24px]' : 'rounded-[24px]',
          )}
        >
          <div
            inert={isRecording}
            className="relative travel flex items-end gap-0.5 p-1"
            style={{ transform: isRecording ? 'translateX(-40px)' : 'none', opacity: isRecording ? 0 : 1 }}
          >
            <IconButton
              label="Attach"
              aria-haspopup="menu"
              aria-expanded={plusAt !== null}
              on={plusAt !== null}
              onClick={(e) => setPlusAt(plusAt ? null : above(e.currentTarget))}
            >
              <Plus
                size={22}
                strokeWidth={1.75}
                aria-hidden="true"
                className="travel"
                style={{ transform: plusAt ? 'rotate(135deg)' : 'none' }}
              />
            </IconButton>
            <IconButton
              label="Emoji, stickers and GIFs"
              aria-haspopup="menu"
              aria-expanded={emojiAt !== null}
              on={emojiAt !== null}
              onClick={(e) => setEmojiAt(emojiAt ? null : above(e.currentTarget))}
            >
              <Smile size={21} strokeWidth={1.75} aria-hidden="true" />
            </IconButton>
            <div className="relative flex min-w-0 flex-1">
              <textarea
                ref={(el) => {
                  textareaRef.current = el;
                  setMessageBox(el);
                }}
                name="message-composer"
                rows={1}
                dir="auto"
                value={draft}
                aria-label={isEditing ? 'Edit message' : 'Write a message'}
                placeholder={
                  attached.length > 0 ? 'Add a caption' : isEditing ? (target?.media ? 'Edit caption' : 'Edit message') : 'Write a message'
                }
                onChange={(e) => {
                  setDraft(chatId, e.target.value);
                  setCursor(e.target.selectionStart);
                  if (e.target.value.trim()) emitComposingThrottled(chatId);
                  else emitPaused(chatId);
                }}
                aria-autocomplete="list"
                aria-controls={suggesting ? LIST_ID : undefined}
                aria-activedescendant={suggesting && choice >= 0 ? optionId(choice) : undefined}
                onSelect={(e) => {
                  const { selectionStart: from, selectionEnd: to } = e.currentTarget;
                  // Nothing is offered over a marked piece of text
                  setCursor(from === to ? from : Infinity);
                }}
                onBlur={() => {
                  if (lastPresenceStateRef.current === 'composing') emitPaused(chatId);
                }}
                onPaste={(e) => {
                  if (e.clipboardData.files.length === 0) return;
                  e.preventDefault();
                  void addFiles(e.clipboardData.files);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (suggesting && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
                    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
                    const known = step !== 0 || e.key === 'Escape' || (['Enter', 'Tab'].includes(e.key) && choice >= 0);
                    if (known) {
                      e.preventDefault();
                      e.stopPropagation();
                      e.nativeEvent.stopImmediatePropagation();
                      if (step) setChoice(choice < 0 ? (step > 0 ? 0 : suggestions.length - 1) : (choice + step + suggestions.length) % suggestions.length);
                      else if (e.key === 'Escape') setShut(typed!.start);
                      else complete(suggestions[choice]!);
                      return;
                    }
                  }
                  if (draft === '' && attached.length === 0 && !isEditing && holdSpace(e)) {
                    e.preventDefault();
                    return;
                  }
                  if (
                    (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
                    !e.ctrlKey &&
                    !e.altKey &&
                    !e.metaKey &&
                    (e.shiftKey || composer.mode === 'reply' ? stepThroughReplies : stepThroughOwnMessages)(e.key === 'ArrowUp' ? -1 : 1)
                  ) {
                    e.preventDefault();
                  } else if (e.key === 'Enter' && e.shiftKey && continueList(e.currentTarget)) {
                    e.preventDefault();
                  } else if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (!e.repeat) void submit();
                  }
                }}
                className="min-h-10 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-[9px] text-[15px] leading-[22px] text-ink outline-none placeholder:text-ink3"
              />
              <Caret key={chatId} />
              <LiveMarks text={draft} field={textareaRef} />
            </div>
            <button
              type="button"
              aria-label={isEditing ? 'Save' : canSend ? 'Send' : 'Record a voice message'}
              title={isEditing ? 'Save (Enter)' : canSend ? 'Send (Enter)' : 'Record a voice message (hold Space)'}
              disabled={isEditing && !canSend}
              onClick={() => {
                if (canSend) void submit();
                else record('running');
              }}
              className="press focus-ring-in relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full disabled:opacity-40"
            >
              {/* The green grows out of the middle when there is something to send */}
              <span
                aria-hidden="true"
                className="travel absolute inset-0 rounded-full bg-green"
                style={{ transform: canSend || isEditing ? 'none' : 'scale(0.4)', opacity: canSend || isEditing ? 1 : 0 }}
              />
              <Swap id={isEditing ? 'save' : canSend ? 'send' : 'mic'} turn={40}>
                {isEditing ? (
                  <Check size={20} strokeWidth={2.25} aria-hidden="true" className="text-green-ink" />
                ) : canSend ? (
                  <SendHorizontal size={19} strokeWidth={2} aria-hidden="true" className="text-green-ink" />
                ) : (
                  <Mic size={21} strokeWidth={1.75} aria-hidden="true" className="text-ink2" />
                )}
              </Swap>
            </button>
          </div>

          <AnimatePresence>
            {isRecording && (
              <Pop
                key="recording"
                away="translateX(48px)"
                className="absolute inset-0"
              >
                <div
                  ref={recordingRef}
                  tabIndex={-1}
                  role="group"
                  aria-label="Voice message"
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' && !e.repeat && take !== 'held') void sendVoice();
                    else if (e.code !== 'Space') return;
                    else if (take === 'running' && !e.repeat) pause();
                    else if (listen.playing) {
                      if (!e.repeat) listen.stop();
                    } else if (take === 'paused' || (take === 'held' && !e.repeat)) holdAgain(e);
                    e.preventDefault();
                  }}
                  // The same gap on every side of the round buttons at both ends
                  className="flex h-full items-center gap-3 px-1 outline-none"
                >
                <IconButton
                  label="Throw the recording away (Esc)"
                  className="hover:text-danger"
                  onClick={() => {
                    emitPaused(chatId);
                    clearComposerTarget();
                  }}
                >
                  <Trash2 size={20} strokeWidth={1.75} aria-hidden="true" />
                </IconButton>
                {/* The light of the recording becomes the button that plays it */}
                <span className="relative -mx-1 flex h-10 w-10 shrink-0 items-center justify-center">
                  <AnimatePresence initial={false}>
                    {take === 'paused' && recorder ? (
                      <Pop key="play" away="scale(0.4)" className="absolute inset-0">
                        <IconButton
                          label={listen.playing ? 'Stop listening (Space)' : 'Listen to it first'}
                          onClick={() => {
                            useLannerStore.getState().pauseVoiceNote();
                            listen.toggle();
                            recordingRef.current?.focus({ preventScroll: true });
                          }}
                        >
                          <Swap id={listen.playing ? 'stop' : 'play'}>
                            {listen.playing ? (
                              <Pause size={20} strokeWidth={1.75} aria-hidden="true" />
                            ) : (
                              <Play size={20} strokeWidth={1.75} aria-hidden="true" />
                            )}
                          </Swap>
                        </IconButton>
                      </Pop>
                    ) : (
                      <Pop key="dot" away="scale(0.4)" className="absolute inset-0 flex items-center justify-center">
                        <span aria-hidden="true" className={cn('h-2.5 w-2.5 rounded-full', recorder ? 'rec-dot bg-danger' : 'bg-ink3')} />
                      </Pop>
                    )}
                  </AnimatePresence>
                </span>
                <span role="timer" className="w-10 text-[15px] text-ink tabular-nums">
                  {formatDuration(recordingMs)}
                </span>
                <RecordingLine recorder={recorder} whole={take === 'paused' && recorder !== null} listen={listen} />
                {(take !== 'running' || !recorder) && (
                  <span key={recorder ? take : 'asking'} role="status" className="content-in shrink-0 text-[14px] text-ink2 max-[560px]:sr-only">
                    {!recorder ? 'Starting the microphone…' : take === 'held' ? 'Let go to pause' : listen.playing ? 'Playing, Space stops' : 'Paused, Space goes on'}
                  </span>
                )}
                <IconButton
                  label={take === 'paused' ? 'Go on recording (Space)' : 'Pause (Space)'}
                  disabled={!recorder}
                  onClick={() => {
                    if (take === 'paused') goOn('running');
                    else pause();
                    // Enter sends, also after a click
                    recordingRef.current?.focus({ preventScroll: true });
                  }}
                >
                  <Swap id={take === 'paused' ? 'on' : 'pause'}>
                    {take === 'paused' ? (
                      <Mic size={20} strokeWidth={1.75} aria-hidden="true" className="text-danger" />
                    ) : (
                      <Pause size={20} strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </Swap>
                </IconButton>
                <IconButton
                  label="Can be listened to only once"
                  aria-pressed={voiceOnce}
                  disabled={!recorder}
                  className={cn(voiceOnce && 'bg-green text-green-ink hover:bg-green hover:text-green-ink')}
                  onClick={() => {
                    setVoiceOnce(!voiceOnce);
                    recordingRef.current?.focus({ preventScroll: true });
                  }}
                >
                  <Once />
                </IconButton>
                <button
                  type="button"
                  aria-label="Send voice message"
                  title="Send (Enter)"
                  disabled={!recorder}
                  onClick={() => void sendVoice()}
                  className="press focus-ring-in flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-green text-green-ink disabled:opacity-40"
                >
                  <SendHorizontal size={19} strokeWidth={2} aria-hidden="true" />
                </button>
                </div>
              </Pop>
            )}
          </AnimatePresence>
        </div>
      </div>

      <input
        ref={photoRef}
        type="file"
        accept="image/*,video/*"
        multiple
        hidden
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void addFiles(e.target.files, true);
          e.target.value = '';
        }}
      />
      <AnimatePresence>
        {attached
          .filter((a) => a.id === editing)
          .map((item) => (
            <PhotoEditor
              key={item.id}
              url={item.original?.url ?? item.url}
              width={item.width}
              height={item.height}
              drawing={item.drawing}
              from={() => document.querySelector(`[data-attached="${item.id}"]`)}
              onDone={(drawing) => void finishEditing(item, drawing)}
              onClose={(unsaved) => {
                setEditing(null);
                focusMessageBox();
                if (unsaved) showNotice('Drawing not kept', () => void finishEditing(item, unsaved));
              }}
            />
          ))}
      </AnimatePresence>
      <Menu at={plusAt} label="Attach" onClose={closePlus}>
        <MenuItem
          icon={ImageIcon}
          onSelect={() => {
            closePlus();
            photoRef.current?.click();
          }}
        >
          Photos and videos
        </MenuItem>
        <MenuItem
          icon={FileText}
          onSelect={() => {
            closePlus();
            fileRef.current?.click();
          }}
        >
          File
        </MenuItem>
        <MenuItem
          icon={ChartBar}
          onSelect={() => {
            closePlus();
            setPollOpen(true);
          }}
        >
          Poll
        </MenuItem>
        <p className="px-2.5 pt-1 pb-1.5 text-[12px] text-ink2">Or drop or paste them into the chat</p>
      </Menu>
      <NewPoll
        open={pollOpen}
        onClose={() => setPollOpen(false)}
        onSend={async (poll) => {
          // A poll is always new: the message being changed stays as it is
          await sendMessage(poll.question, { kind: 'poll', poll, chatId, from: isEditing ? { mode: 'idle', targetMessage: null } : undefined, keepDraft: true });
          setPollOpen(false);
          focusMessageBox();
        }}
      />
      <Menu at={emojiAt} label="Emoji, stickers and GIFs" onClose={closeEmoji}>
        <Picker onEmoji={insert} onClip={(kind, clip) => void sendClip(kind, clip)} />
      </Menu>
    </div>
  );
}

function Files({
  files,
  onRemove,
  onEdit,
}: {
  files: Attached[];
  onRemove: (index: number) => void;
  onEdit: (id: number) => void;
}) {
  return (
    <ul className="flex gap-2 overflow-x-auto pb-1">
      {files.map(({ id, file, url, kind, thumbUrl, durationMs, pageCount, once }, i) => (
        <li key={id} className="content-in relative shrink-0">
          {kind === 'image' && file.type !== 'image/gif' ? (
            <button
              type="button"
              data-attached={id}
              aria-label={`Draw or write on ${file.name}`}
              title="Draw or write on it"
              onClick={() => onEdit(id)}
              className="press focus-ring block rounded-[14px]"
            >
              <img src={url} alt="" className="h-20 w-20 rounded-[14px] object-cover" />
              <span
                aria-hidden="true"
                className="absolute bottom-1 left-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white"
              >
                <Pencil size={13} strokeWidth={2} />
              </span>
            </button>
          ) : kind === 'image' || kind === 'video' ? (
            <>
              <img src={thumbUrl ?? url} alt={file.name} className="h-20 w-20 rounded-[14px] object-cover" />
              {kind === 'video' && (
                <span className="absolute bottom-1 left-1 rounded-full bg-black/65 px-1.5 py-1 text-[11px] leading-none text-white tabular-nums">
                  {durationMs === undefined ? 'Video' : formatDuration(durationMs)}
                </span>
              )}
            </>
          ) : (
            <span className="flex h-20 w-56 items-center gap-2.5 overflow-hidden rounded-[14px] bg-inset pe-8">
              {thumbUrl ? (
                <img src={thumbUrl} alt="" className="content-in h-20 w-16 shrink-0 object-cover object-top" />
              ) : (
                createElement(kind === 'audio' ? Music : FileText, { size: 24, strokeWidth: 1.5, 'aria-hidden': true, className: 'ms-3 shrink-0 text-ink2' })
              )}
              <span className="min-w-0">
                <bdi className="block truncate text-[14px] font-semibold">{file.name}</bdi>
                <span className="block text-[12px] leading-4 text-ink2 tabular-nums">{fileFacts(file.name, file.size, pageCount)}{kind === 'audio' && durationMs ? `, ${formatDuration(durationMs)}` : ''}</span>
              </span>
            </span>
          )}
          {once && (
            <span className="content-in pointer-events-none absolute right-1 bottom-1 flex h-6 w-6 items-center justify-center rounded-full bg-green text-green-ink">
              <Once size={16} />
            </span>
          )}
          <button
            type="button"
            aria-label={`Remove ${file.name}`}
            title="Remove"
            onClick={() => onRemove(i)}
            className="press focus-ring absolute top-1 right-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white"
          >
            <X size={14} strokeWidth={2} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}
