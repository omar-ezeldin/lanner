import {
  ArrowUp,
  Check,
  CornerUpLeft,
  ImagePlus,
  Mic,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { formatDuration } from '@/lib/format';
import {
  EXIT,
  SPRING_FLUID,
  SPRING_SNAPPY,
  scaleTransitionForSlowMo,
} from '@/motion/springs';
import { useSlidePresence } from '@/motion/useSlidePresence';
import { useLannerStore } from '@/store/useLannerStore';

const LOCAL_MOCK_PHOTOS = [
  {
    id: 'cairo-sunset',
    label: 'Cairo Sunset',
    url: '/mock-media/cairo-sunset.svg',
    fileName: 'cairo-sunset.svg',
  },
  {
    id: 'coffee-brew',
    label: 'Coffee Brew',
    url: '/mock-media/coffee-brew.svg',
    fileName: 'coffee-brew.svg',
  },
  {
    id: 'obsidian-desk',
    label: 'Obsidian Desk',
    url: '/mock-media/obsidian-desk.svg',
    fileName: 'obsidian-desk.svg',
  },
  {
    id: 'design-tokens',
    label: 'Design Tokens',
    url: '/mock-media/design-tokens.svg',
    fileName: 'design-tokens.svg',
  },
  {
    id: 'lanner-arch',
    label: 'Architecture',
    url: '/mock-media/lanner-architecture.svg',
    fileName: 'lanner-architecture.svg',
  },
] as const;

/**
 * The reply / edit strip on top of the message box. It takes its full height at
 * once and slides up from behind the box, so nothing is laid out while it moves
 * and the message list can glide with it. On its way out it no longer takes up
 * room: it hangs above the box and slides back behind it.
 */
function ContextStrip({ children }: { children: React.ReactNode }) {
  const { ref, isPresent } = useSlidePresence<HTMLDivElement>('y');
  return (
    <div
      className={cn(
        'overflow-hidden',
        !isPresent && 'pointer-events-none absolute inset-x-0 bottom-full',
      )}
    >
      <div
        ref={ref}
        className="rounded-t-2xl border border-b-0 border-glass-border bg-glass shadow-[inset_0_1px_0_var(--color-glass-specular)] transition-colors group-focus-within/dock:border-accent/65"
      >
        {children}
      </div>
    </div>
  );
}

interface ComposerDockProps {
  chatId: string;
  onHeightChange?: (height: number) => void;
  /** Brings a message into view and marks it, without a moving scroll. */
  onShowMessage?: (messageId: string) => void;
}

const PRESENCE_THROTTLE_MS = 3000;
const PRESENCE_IDLE_MS = 3500;

export function ComposerDock({
  chatId,
  onHeightChange,
  onShowMessage,
}: ComposerDockProps) {
  const composer = useLannerStore((s) => s.composer);
  const slowMo = useLannerStore((s) => s.slowMo);
  const setDraft = useLannerStore((s) => s.setDraft);
  const sendMessage = useLannerStore((s) => s.sendMessage);
  const setComposerMode = useLannerStore((s) => s.setComposerMode);
  const clearComposerTarget = useLannerStore((s) => s.clearComposerTarget);
  const sendPresence = useLannerStore((s) => s.sendPresence);

  const [attachOpen, setAttachOpen] = useState(false);
  const [recordingMs, setRecordingMs] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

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
  const hasText = draft.trim().length > 0;
  const isEditing = composer.mode === 'edit' && composer.targetMessage !== null;
  const isReplying =
    composer.mode === 'reply' && composer.targetMessage !== null;
  const isRecording = composer.mode === 'voice';
  // The plain row only eases in when it comes back, not when the app opens
  const hasRecordedRef = useRef(false);
  if (isRecording) hasRecordedRef.current = true;

  const leave = scaleTransitionForSlowMo(EXIT, slowMo);
  const snappy = scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo);
  const fluid = scaleTransitionForSlowMo(SPRING_FLUID, slowMo);

  // The strip and the text change the height in one step: report it before the
  // paint, so the message list moves in the same frame
  const stripOpen = isReplying || isEditing;
  useLayoutEffect(() => {
    const input = textareaRef.current;
    if (input) {
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 136)}px`;
    }
    const el = containerRef.current;
    if (el) onHeightChange?.(Math.ceil(el.getBoundingClientRect().height));
  }, [chatId, draft, onHeightChange, stripOpen]);

  // Everything else that changes it, via ResizeObserver for dynamic timeline bottom inset
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !onHeightChange) return;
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

  // Focus textarea when entering reply or edit mode
  useEffect(() => {
    if (isReplying || isEditing) {
      textareaRef.current?.focus();
    }
  }, [isReplying, isEditing]);

  // Close photo picker & flush paused presence when switching chats
  useEffect(() => {
    const prevChatId = activePresenceChatRef.current;
    if (prevChatId !== chatId) {
      emitPaused(prevChatId);
      activePresenceChatRef.current = chatId;
    }
    setAttachOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  // Cleanup idle timer and send paused on unmount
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
      setRecordingMs(0);
      if (lastPresenceStateRef.current === 'recording') {
        emitPaused(chatId);
      }
      return;
    }
    clearIdleTimer();
    lastPresenceStateRef.current = 'recording';
    void sendPresence(chatId, 'recording');
    const startedAt = Date.now();
    const id = window.setInterval(() => {
      setRecordingMs(Date.now() - startedAt);
    }, 200);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecording, chatId]);

  // Up in an empty box edits your last message; Up again goes further back, Down
  // comes forward and then out. A changed text stays put: the arrows move the
  // caret there, as usual.
  const stepThroughOwnMessages = (step: -1 | 1): boolean => {
    const target = isEditing ? composer.targetMessage : null;
    if (target ? draft !== target.body : composer.mode !== 'idle' || draft) {
      return false;
    }
    if (!target && step === 1) return false;
    const own = (useLannerStore.getState().messagesByChat[chatId] ?? []).filter(
      (m) => m.fromMe && m.kind === 'text' && !m.deleted && m.body,
    );
    const at = target ? own.findIndex((m) => m.id === target.id) : own.length;
    if (at === -1) return false;
    const next = own[at + step];
    if (next) {
      setComposerMode('edit', next);
      onShowMessage?.(next.id);
    } else if (step === 1) {
      clearComposerTarget();
    }
    return true;
  };

  const handleSubmit = async () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    emitPaused(chatId);
    await sendMessage(trimmed);
    setAttachOpen(false);
    textareaRef.current?.focus();
  };

  const handleSendPhoto = async (photo: (typeof LOCAL_MOCK_PHOTOS)[number]) => {
    const caption = draft.trim();
    emitPaused(chatId);
    setAttachOpen(false);
    await sendMessage(caption || photo.label, {
      kind: 'image',
      media: {
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: photo.fileName,
        caption: caption || photo.label,
        sizeBytes: 6_200,
        width: 800,
        height: 520,
        thumbUrl: photo.url,
        fullUrl: photo.url,
      },
    });
  };

  const handleSendVoice = async () => {
    const durationMs = Math.max(2000, recordingMs);
    const waveform = Array.from({ length: 32 }, (_, idx) =>
      Number(
        (0.22 + Math.abs(Math.sin(idx * 0.62 + durationMs * 0.002)) * 0.72).toFixed(2),
      ),
    );
    emitPaused(chatId);
    clearComposerTarget();
    await sendMessage('', {
      kind: 'voice',
      voiceNote: {
        url: '/mock-media/voice-note-demo.ogg',
        mimeType: 'audio/ogg; codecs=opus',
        durationMs,
        waveform,
        listened: false,
      },
    });
  };

  return (
    <div
      ref={containerRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          if (attachOpen) {
            e.preventDefault();
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            setAttachOpen(false);
          } else if (isReplying || isEditing || isRecording) {
            e.preventDefault();
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            emitPaused(chatId);
            clearComposerTarget();
          }
        }
      }}
      className="pointer-events-none absolute right-0 bottom-0 left-0 z-30 flex flex-col items-center gap-2 bg-gradient-to-t from-canvas via-canvas/90 to-transparent px-4 pt-3 pb-3"
    >
      {/* Quick local photo picker strip */}
      <AnimatePresence>
        {attachOpen && !isRecording && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98, transition: leave }}
            transition={fluid}
            role="dialog"
            aria-label="Attach photo"
            className="pointer-events-auto w-full max-w-[920px] rounded-2xl border border-glass-border bg-glass p-2.5 shadow-[inset_0_1px_0_var(--color-glass-specular)]"
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[12.5px] font-normal text-secondary">
                Choose a photo to send
              </span>
              <button
                type="button"
                onClick={() => setAttachOpen(false)}
                aria-label="Close photo picker"
                className="flex h-6 w-6 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
              >
                <X size={13} strokeWidth={1.65} aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-5 gap-2">
              {LOCAL_MOCK_PHOTOS.map((photo) => (
                <button
                  key={photo.id}
                  type="button"
                  onClick={() => void handleSendPhoto(photo)}
                  className="group overflow-hidden rounded-xl border border-hairline bg-surface text-start transition-colors hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                >
                  <img
                    src={photo.url}
                    width={160}
                    height={104}
                    alt={photo.label}
                    className="h-16 w-full object-cover transition-transform group-hover:scale-[1.03]"
                  />
                  <span className="block truncate px-2 py-1 text-[11px] font-normal text-primary">
                    {photo.label}
                  </span>
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Composer: the reply strip, and the message box it slides out of */}
      <div
        data-flip="box"
        className="group/dock pointer-events-auto relative w-full max-w-[920px]"
      >
        <AnimatePresence initial={false}>
          {(isReplying || isEditing) && composer.targetMessage && (
            <ContextStrip key="context-strip">
              <div className="flex items-center justify-between gap-3 px-3.5 py-2">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-text">
                    {isEditing ? (
                      <Pencil size={13} strokeWidth={1.65} aria-hidden="true" />
                    ) : (
                      <CornerUpLeft
                        size={13}
                        strokeWidth={1.65}
                        aria-hidden="true"
                      />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-semibold text-accent-text">
                      {isEditing
                        ? 'Editing message'
                        : `Replying to ${
                            composer.targetMessage.fromMe
                              ? 'yourself'
                              : composer.targetMessage.senderName || 'contact'
                          }`}
                    </p>
                    <p className="truncate text-left text-[12.5px] leading-[1.45] text-secondary">
                      <bdi
                        dir="auto"
                        lang={getBidiProps(composer.targetMessage.body).lang}
                      >
                        {composer.targetMessage.body ||
                          (composer.targetMessage.kind === 'image'
                            ? 'Photo'
                            : composer.targetMessage.kind === 'voice'
                              ? 'Voice note'
                              : 'Attachment')}
                      </bdi>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={clearComposerTarget}
                  aria-label={isEditing ? 'Cancel editing' : 'Cancel reply'}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                >
                  <X size={14} strokeWidth={1.65} aria-hidden="true" />
                </button>
              </div>
            </ContextStrip>
          )}
        </AnimatePresence>

        <div
          className={cn(
            'relative overflow-hidden rounded-b-2xl border border-glass-border bg-glass transition-colors group-focus-within/dock:border-accent/65',
            stripOpen
              ? 'border-t-hairline group-focus-within/dock:border-t-hairline'
              : 'rounded-t-2xl shadow-[inset_0_1px_0_var(--color-glass-specular)]',
          )}
        >
        {/* Voice Recording Row vs Standard Composer Row */}
          {isRecording ? (
            <div
              key="composer-recording"
              className="row-swap-in flex items-center justify-between gap-3 px-3 py-2"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden="true"
                  className="rec-dot h-2.5 w-2.5 shrink-0 rounded-full bg-danger"
                />
                <span className="text-[14px] font-semibold text-primary">
                  Recording voice note…
                </span>
                {/* Subtle GPU scaleY equalizer bars */}
                <div
                  aria-hidden="true"
                  className="flex h-4 items-center gap-[3px]"
                >
                  {[0.55, 0.95, 0.7, 1, 0.6].map((peak, i) => (
                    <span
                      key={i}
                      style={
                        {
                          '--peak': peak,
                          animationDuration: `${750 + i * 110}ms`,
                          animationDelay: `${i * -160}ms`,
                        } as React.CSSProperties
                      }
                      className="rec-bar h-3.5 w-[2.5px] origin-center rounded-full bg-danger/75"
                    />
                  ))}
                </div>
                <span className="text-[12.5px] text-secondary tabular-nums">
                  {formatDuration(recordingMs)}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    emitPaused(chatId);
                    clearComposerTarget();
                  }}
                  aria-label="Discard voice recording"
                  title="Discard recording"
                  className="press flex h-9 w-9 items-center justify-center rounded-xl text-secondary transition-colors hover:bg-surface-hover hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                >
                  <Trash2 size={17} strokeWidth={1.65} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => void handleSendVoice()}
                  aria-label="Send voice note"
                  title="Send voice note"
                  className="press flex h-9 w-9 items-center justify-center rounded-xl bg-accent-solid text-[#ffffff] transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                >
                  <ArrowUp size={18} strokeWidth={1.65} aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : (
            <div
              key="composer-standard"
              className={cn(
                'flex items-end gap-2 px-2.5 py-2',
                hasRecordedRef.current && 'row-swap-in row-swap-back',
              )}
            >
              {/* Attach Photo Toggle */}
              <button
                type="button"
                onClick={() => setAttachOpen((prev) => !prev)}
                aria-label="Attach photo"
                aria-expanded={attachOpen}
                title="Attach photo"
                className={cn(
                  'press',
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                  attachOpen
                    ? 'border border-hairline bg-surface text-accent-text'
                    : 'text-secondary hover:bg-surface-hover hover:text-primary',
                )}
              >
                <ImagePlus size={18} strokeWidth={1.65} aria-hidden="true" />
              </button>

              {/* Auto-resizing bidi textarea */}
              <textarea
                ref={textareaRef}
                name="message-composer"
                rows={1}
                dir="auto"
                value={draft}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraft(chatId, val);
                  if (val.trim().length > 0) {
                    emitComposingThrottled(chatId);
                  } else {
                    emitPaused(chatId);
                  }
                }}
                onBlur={() => {
                  if (lastPresenceStateRef.current === 'composing') {
                    emitPaused(chatId);
                  }
                }}
                onKeyDown={(e) => {
                  if (
                    (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
                    !e.shiftKey &&
                    !e.ctrlKey &&
                    !e.altKey &&
                    !e.metaKey &&
                    !e.nativeEvent.isComposing &&
                    stepThroughOwnMessages(e.key === 'ArrowUp' ? -1 : 1)
                  ) {
                    e.preventDefault();
                  } else if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmit();
                  } else if (e.key === 'Escape') {
                    if (attachOpen) {
                      e.preventDefault();
                      e.stopPropagation();
                      e.nativeEvent.stopImmediatePropagation();
                      setAttachOpen(false);
                    } else if (isReplying || isEditing) {
                      e.preventDefault();
                      e.stopPropagation();
                      e.nativeEvent.stopImmediatePropagation();
                      clearComposerTarget();
                    }
                  }
                }}
                placeholder={
                  isEditing ? 'Edit message…' : 'Write a message…'
                }
                aria-label={isEditing ? 'Edit message' : 'Write a message'}
                className="max-h-[136px] min-h-[36px] flex-1 resize-none bg-transparent py-1.5 text-[14px] leading-[1.5] text-primary placeholder:text-muted focus:outline-none"
              />

              {/* Layered cross-morph Send / Voice Mic Action Button */}
              <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-xl">
                <AnimatePresence mode="sync" initial={false}>
                  {hasText || isEditing ? (
                    <motion.button
                      key="send-btn"
                      type="button"
                      initial={{ opacity: 0, scale: 0.72, rotate: -14 }}
                      animate={{ opacity: hasText ? 1 : 0.45, scale: 1, rotate: 0 }}
                      exit={{ opacity: 0, scale: 0.72, rotate: 14, transition: leave }}
                      whileTap={{ scale: 0.94 }}
                      transition={snappy}
                      disabled={!hasText}
                      onClick={() => void handleSubmit()}
                      aria-label={
                        isEditing ? 'Save edited message' : 'Send message'
                      }
                      title={
                        isEditing ? 'Save edit (Enter)' : 'Send message (Enter)'
                      }
                      className={cn(
                        'absolute inset-0 flex items-center justify-center rounded-xl bg-accent-solid text-[#ffffff]',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                      )}
                    >
                      {isEditing ? (
                        <Check size={17} strokeWidth={1.65} aria-hidden="true" />
                      ) : (
                        <ArrowUp size={18} strokeWidth={1.65} aria-hidden="true" />
                      )}
                    </motion.button>
                  ) : (
                    <motion.button
                      key="mic-btn"
                      type="button"
                      initial={{ opacity: 0, scale: 0.72, rotate: 14 }}
                      animate={{ opacity: 1, scale: 1, rotate: 0 }}
                      exit={{ opacity: 0, scale: 0.72, rotate: -14, transition: leave }}
                      whileTap={{ scale: 0.94 }}
                      transition={snappy}
                      onClick={() => {
                        setAttachOpen(false);
                        setComposerMode('voice');
                      }}
                      aria-label="Record voice note"
                      title="Record voice note"
                      className="absolute inset-0 flex items-center justify-center rounded-xl text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                    >
                      <Mic size={18} strokeWidth={1.65} aria-hidden="true" />
                    </motion.button>
                  )}
                </AnimatePresence>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
