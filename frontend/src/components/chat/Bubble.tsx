import { AudioFile } from '@/components/chat/AudioFile';
import { soundIn } from '@/lib/audio';
import { AlertCircle, Ban, Check, Download, FileText, Forward, LoaderCircle, Pin, SmilePlus, Star } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MessageMenu } from '@/components/chat/MessageMenu';
import { Poll } from '@/components/chat/Poll';
import { FACE_ROOM, Face } from '@/components/chat/Face';
import { Tail } from '@/components/chat/Tail';
import { LinkCard } from './LinkCard';
import { renderText } from '@/components/chat/text';
import { TYPING_BOX, TypingMarks } from '@/components/chat/TypingBubble';
import { Gif, RoundVideo, Sticker, VideoMark } from '@/components/chat/Clip';
import { VoiceNote, resampleWaveform } from '@/components/chat/VoiceNote';
import { pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { TICK_WORDS, Ticks } from '@/components/ui/Ticks';
import { Still } from '@/components/ui/Still';
import { isFewEmoji } from '@/lib/bigEmoji';
import { getBidiProps } from '@/lib/bidi';
import { Once } from '@/components/ui/Once';
import { cn } from '@/lib/cn';
import { saveFile, openFile } from '@/lib/copy';
import { focusMessageBox, focusNextMessage } from '@/lib/focus';
import { Facts, Focus, Ring, type Way } from '@/components/chat/OnItsWay';
import { Swap } from '@/components/ui/Swap';
import { findWords } from '@/lib/findWords';
import { fileTitle, formatDuration, formatMessageTime } from '@/lib/format';
import { colourGroup, nameColour } from '@/lib/nameColours';
import { canOpen } from '@/lib/openable';
import { isPdf } from '@/lib/pdf';
import { shorten } from '@/lib/shorten';
import { mentionsIn, pairOf } from '@/lib/suggest';
import { messagePreview, onceWords } from '@/lib/preview';
import { groupReactions, shortNames, shownReactions } from '@/lib/reactions';
import { playGrowFrom } from '@/motion/growFrom';
import { EXIT, SLOW_MO_FACTOR, SPRING_BOUNCE, scaleTransitionForSlowMo } from '@/motion/springs';
import { usePopPresence } from '@/motion/usePopPresence';
import { Pop } from '@/motion/Pop';
import { canWriteIn, comingOf, takenBackKey, chatOf, useLannerStore, voiceSpeedOf } from '@/store/useLannerStore';
import { STATUS_CHAT, type MessageRecord } from '@/transport';

export type ClusterPosition = 'single' | 'first' | 'middle' | 'last';

/** The arrow; a ring with the percent while the file is on its way, and one that turns while nobody knows how far it is. */
function SaveMark({ id, way, busy, label, className }: { id: string; way: Way; busy: boolean; label?: boolean; className?: string }) {
  const words = label ? { 'aria-label': busy ? 'Getting the file' : 'Save' } : { 'aria-hidden': true as const };
  return (
    <Swap id={way ? 'ring' : busy ? 'turns' : 'arrow'} className={cn('shrink-0', className)}>
      {way ? (
        <Ring id={id} way={way} className={label ? '-my-2.5 -ms-2.5 -me-1' : '-m-2.5'} />
      ) : busy ? (
        <LoaderCircle size={18} strokeWidth={2} {...words} className="animate-spin motion-reduce:animate-none" />
      ) : (
        <Download size={18} strokeWidth={1.75} {...words} />
      )}
    </Swap>
  );
}

const HOVER_DELAY_MS = 70;

export interface GrownFrom {
  id: string;
  state: 'typing' | 'recording';
  width: number;
  height: number;
}

/** On a voice message: heard or not. Filled and blue when it was, so it doesn't rest on the colour. */
function Heard({ fromMe, on }: { fromMe: boolean; on: boolean }) {
  const words = fromMe ? (on ? 'Played' : 'Not played yet') : on ? 'You listened to it' : 'You have not listened to it yet';
  return (
    <span role="img" aria-label={words} title={words} className={cn('pointer-events-auto inline-flex transition-colors', on && 'text-(--c-read)')}>
      <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="9" y="2" width="6" height="13" rx="3" fill={on ? 'currentColor' : 'none'} />
        <path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3" />
      </svg>
    </span>
  );
}

/** How far long messages were opened, also after they were scrolled away. */
const readOn = new Map<string, number>();

interface BubbleProps {
  message: MessageRecord;
  isGroup: boolean;
  clusterPosition: ClusterPosition;
  quotedMessage?: MessageRecord | null;
  highlighted?: boolean;
  animateEntrance?: boolean;
  onEntranceComplete?: (messageId: string) => void;
  onJumpToMessage?: (messageId: string) => void;
  onOpenMessage?: (chatId: string, messageId: string) => void;
  /** More of a long text is shown: what is read stays where it is. */
  onOpenUp?: (messageId: string) => void;
  /** It takes the place of the typing bubble, which was this large. */
  grownFrom?: GrownFrom | null;
  /** On its way out: deleted for me, or the chat was cleared. */
  leaving?: boolean;
}

/** A line of the chat, or a message. Two parts: the line for an unreadable message can turn into the message itself. */
export const Bubble = memo(function Bubble(props: BubbleProps) {
  if (props.message.kind !== 'system') return <MessageBubble {...props} />;
  return (
    <div className="flex justify-center py-1.5">
      <span className="rounded-lg bg-in px-3 py-1.5 text-[12px] text-ink2"><span className="own-ink block">{props.message.body}</span></span>
    </div>
  );
});

function MessageBubble({
  message,
  isGroup,
  clusterPosition,
  quotedMessage,
  highlighted = false,
  animateEntrance = false,
  onEntranceComplete,
  onJumpToMessage,
  onOpenMessage,
  onOpenUp,
  leaving = false,
  grownFrom = null,
}: BubbleProps) {
  const selecting = useLannerStore((s) => s.selected !== null);
  const chosen = useLannerStore((s) => s.selected?.includes(message.id) ?? false);
  const toggleSelected = useLannerStore((s) => s.toggleSelected);
  const wasSelecting = useRef(false);
  if (selecting) wasSelecting.current = true;
  const dark = useLannerStore((s) => s.theme === 'obsidian');
  const slowMo = useLannerStore((s) => s.slowMo);
  const setComposerMode = useLannerStore((s) => s.setComposerMode);
  const setLightboxMediaId = useLannerStore((s) => s.setLightboxMediaId);

  const takenBack = useLannerStore((s) => (message.deleted ? s.takenBack[takenBackKey(s.activeAccountId, message.id)] : undefined));

  const [near, setNear] = useState(false);
  const [menu, setMenu] = useState<{ at: MenuPoint; reactOnly: boolean; link?: string } | null>(null);
  const lastMenu = useRef<{ reactOnly: boolean; link?: string }>({ reactOnly: false });
  if (menu) lastMenu.current = menu;
  const closeMenu = useCallback(() => setMenu(null), []);
  // Most messages are never pointed at; those that were keep what lets their
  // buttons and menu leave as they came
  const touched = useRef(false);
  if (near || menu) touched.current = true;

  // A short wait, so messages passing under a resting pointer build nothing
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const bubbleRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (grownFrom && bubbleRef.current) return playGrowFrom(bubbleRef.current, grownFrom, useLannerStore.getState().slowMo);
  }, [grownFrom]);

  // Deleted, or brought back: only then does the content come in again
  const wasDeleted = useRef(message.deleted);
  const changed = useRef(false);
  if (wasDeleted.current !== message.deleted) {
    wasDeleted.current = message.deleted;
    changed.current = true;
  }

  const { fromMe, deleted } = message;
  const first = clusterPosition === 'single' || clusterPosition === 'first';
  // Told about, never shown: it can only be opened on a phone
  const once = deleted ? undefined : message.viewOnce;
  const media = deleted || once ? undefined : message.media;
  const sticker = media?.kind === 'sticker' ? media : null;
  const gif = media?.kind === 'video' && media.gif ? media : null;
  // A photo, or a video's first picture: both open the viewer
  const round = media?.kind === 'video' && media.round ? media : null;
  const image = media?.kind === 'image' || (media?.kind === 'video' && !gif && !round) ? media : null;
  const video = image?.kind === 'video';
  // These lie on the chat by themselves, without a bubble
  const loose = sticker ?? round;
  const file = media && !image && !gif && !loose ? media : null;
  // A file that shows its first page looks like a photo, with its name under it
  const page = file?.thumbUrl ? file : null;
  const photo = Boolean(image || gif);
  const wide = photo || Boolean(page);
  const voice = !deleted && !once ? message.voiceNote : undefined;
  const sound = file && soundIn(message);
  const poll = !deleted && message.poll;
  const whole = deleted || poll || once ? '' : message.body.trim();
  const [more, setMore] = useState(() => readOn.get(message.id) ?? 0);
  const cut = useMemo(() => shorten(whole, more), [whole, more]);
  const text = cut ?? whole;
  // Found further down than what is shown: open it until the word is there
  const lookedFor = useLannerStore((s) => (s.found?.messageId === message.id ? s.found.query : null));
  useEffect(() => {
    if (lookedFor && cut !== null && findWords(cut, lookedFor).length === 0) setMore((m) => m + 1);
  }, [cut, lookedFor]);
  const readMore = cut === null ? undefined : () => {
    readOn.set(message.id, more + 1);
    setMore(more + 1);
    onOpenUp?.(message.id);
  };
  const dir = getBidiProps(message.body, message.mentions);
  // Not after the address was edited away
  const link = !deleted && message.kind === 'text' && message.link && message.body.includes(message.link.url.replace(/^https:\/\//, '')) ? message.link : null;
  const bigEmoji = Boolean(text) && !media && !quotedMessage && isFewEmoji(text);
  const quote = !deleted && quotedMessage ? quotedMessage : null;
  const named = isGroup && !fromMe && first && Boolean(message.senderName);
  // What stands over a photo; without it the photo is the top of the bubble
  const above = named || (Boolean(message.forwarded) && !deleted) || Boolean(quote);
  // A photo's bubble is a plain rounded box
  const tail = first && !wide;
  // What has a box in it: the same thin edge on every side
  const thin = Boolean(quote) || Boolean(link) || Boolean(file && !page);
  // The names over such a box keep off it
  const boxed = thin && 'mb-1';
  const quoteText = quote ? messagePreview(quote) : '';
  const quoteDir = getBidiProps(quoteText);

  const meta = (
    <span
      dir="ltr"
      className="inline-flex shrink-0 items-center gap-1 text-[11px] leading-none whitespace-nowrap text-(--meta) tabular-nums"
    >
      {message.isPinned && !deleted && <Pin size={11} strokeWidth={2} aria-label="Pinned" />}
      <StarMark on={message.isStarred && !deleted} live={touched.current} />
      {voice && <Heard fromMe={fromMe} on={Boolean(voice.listened)} />}
      {message.editedAt && !deleted && <span>edited</span>}
      {deleted ? (
        <time dateTime={message.createdAt}>{formatMessageTime(message.createdAt)}</time>
      ) : (
        <button
          type="button"
          dir="ltr"
          tabIndex={-1}
          aria-label={`${formatMessageTime(message.createdAt)}${fromMe ? `, ${TICK_WORDS[message.status]}` : ''}. Message info`}
          title="Message info"
          onClick={() => useLannerStore.getState().setInfoFor(message)}
          onDoubleClick={(e) => e.stopPropagation()}
          // Easier to hit than it looks
          className="press pointer-events-auto relative inline-flex cursor-pointer items-center gap-1 transition-colors after:absolute after:-inset-x-1.5 after:-inset-y-2 hover:text-ink"
        >
          <time dateTime={message.createdAt}>{formatMessageTime(message.createdAt)}</time>
          {fromMe && <Ticks status={message.status} />}
        </button>
      )}
    </span>
  );

  // In a chat of two a name after @ comes as plain text
  const pair = useLannerStore((s) => (message.mentions?.length || !text.includes('@') ? undefined : chatOf(s, message.chatId)));
  const me = useLannerStore((s) => s.accounts.find((a) => a.id === s.activeAccountId)?.displayName ?? '');
  const mentions = pair ? mentionsIn(text, pairOf(pair, me), [], true) : message.mentions;

  // The phone may have to send it first, or doesn't have it any more
  const saving = useLannerStore((s) => !!message.media?.fullUrl && s.savingFiles.includes(message.media.fullUrl));
  // Its file goes out, or comes in for the first time
  const goes = fromMe && message.status === 'sending';
  const coming = useLannerStore((s) => {
    const at = goes ? undefined : comingOf(s, message.id);
    return at === undefined || at === 100 ? undefined : at === null ? 'gone' : 'in';
  });
  const way: Way = !(media || once) || deleted || sticker ? undefined : goes ? 'out' : coming === 'in' ? 'in' : undefined;
  const save = (e: React.MouseEvent, url?: string, name?: string) => {
    e.preventDefault();
    if (url) saveFile(url, name ?? 'File');
  };
  // Pressed anywhere else than on the arrow a file opens, where Lanner can do that
  const opens = useLannerStore((s) => s.opensFiles) && Boolean(message.media) && canOpen(message.media?.fileName, message.media?.mimeType);
  // A PDF is read right here
  const reads = isPdf(message.media?.fileName, message.media?.mimeType);
  const press = (e: React.MouseEvent, url?: string, name?: string) => {
    if (reads && url) {
      e.preventDefault();
      useLannerStore.getState().setReading({ url, name: name ?? 'PDF' });
      return;
    }
    if (!opens) return save(e, url, name);
    e.preventDefault();
    if (url) openFile(url, name ?? '');
  };
  const saveButton = (url?: string, name?: string) => (
    <button
      type="button"
      onClick={(e) => save(e, url, name)}
      onDoubleClick={(e) => e.stopPropagation()}
      aria-label="Save"
      title="Save"
      className="press focus-ring-in flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-(--meta) transition-colors hover:bg-hover hover:text-ink"
    >
      <SaveMark id={message.id} way={way} busy={saving} />
    </button>
  );

  const openMenu = (e: React.MouseEvent) => {
    if (deleted) return;
    e.preventDefault();
    if (selecting) return;
    const link = (e.target as HTMLElement).closest<HTMLAnchorElement>('[data-text] a, a[data-link]')?.href;
    setMenu({ at: { x: e.clientX, y: e.clientY }, reactOnly: false, link });
  };

  return (
    <article
      data-message-id={message.id}
      onContextMenu={openMenu}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        const box = e.currentTarget;
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') focusNextMessage(box, e.key === 'ArrowUp' ? -1 : 1);
        else if (e.key === 'Enter' && !deleted && !selecting) {
          const bubble = box.querySelector('.bubble') ?? box;
          setMenu({ at: pointBelow(bubble, true), reactOnly: false });
        } else if (e.key === 'Escape') focusMessageBox();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      aria-label={`${fromMe ? 'You' : (message.senderName ?? 'Contact')}, ${formatMessageTime(message.createdAt)}`}
      onPointerEnter={(e) => {
        if (deleted || e.pointerType === 'touch') return;
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setNear(true), HOVER_DELAY_MS);
      }}
      onPointerLeave={() => {
        window.clearTimeout(timer.current);
        setNear(false);
      }}
      onFocus={() => !deleted && setNear(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setNear(false);
      }}
      onDoubleClick={(e) => {
        // On the empty side as well as on the bubble; a double click on a word selects it
        if (deleted || (e.target as HTMLElement).closest('button, a, [role="slider"], [data-text]')) return;
        if (canWriteIn(message.chatId)) setComposerMode('reply', message);
      }}
      style={{ paddingLeft: isGroup && !fromMe ? FACE_ROOM : undefined }}
      className={cn('relative flex w-full rounded-lg outline-none focus-visible:bg-ink/5', leaving && 'message-leave', fromMe ? 'items-end justify-end' : 'justify-start')}
    >
      <div
        className={cn(
          'travel relative flex max-w-[min(75%,620px)] flex-col max-[760px]:max-w-[86%]',
          fromMe ? 'items-end' : 'items-start',
          animateEntrance && 'message-arrive',
          fromMe ? 'origin-bottom-right' : 'origin-bottom-left',
        )}
        style={
          {
            '--slow': slowMo ? SLOW_MO_FACTOR : 1,
            // Makes room for the tick
            transform: selecting && !fromMe ? 'translateX(34px)' : undefined,
          } as React.CSSProperties
        }
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget && e.animationName !== 'content-in') {
            onEntranceComplete?.(message.id);
          }
        }}
      >
        {isGroup && !fromMe && first && (
          // The name over the message is the same thing to press, and is read out
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            data-face
            title={message.senderName}
            onClick={() => useLannerStore.getState().setPersonCard({ id: message.senderId, name: message.senderName ?? '' })}
            className="press absolute top-0 flex rounded-full"
            style={{ left: -FACE_ROOM }}
          >
            <Face chatId={message.chatId} id={message.senderId} name={message.senderName ?? ''} />
          </button>
        )}
        <div
          ref={bubbleRef}
          style={
            {
              '--meta': fromMe ? 'var(--c-out-meta)' : 'var(--c-ink2)',
              // A sticker with nothing else has no bubble
              backgroundColor: loose || (photo && !above && !text) ? 'transparent' : fromMe ? 'var(--c-out)' : 'var(--c-in)',
            } as React.CSSProperties
          }
          className={cn(
            'bubble relative max-w-full min-w-0 rounded-[10px] text-ink',
            fromMe && 'bubble-out',
            highlighted && 'bubble-lit',
            goes && !voice && (!media || sticker) && 'bubble-sending',
            tail && (fromMe ? 'rounded-tr-none' : 'rounded-tl-none'),
            wide
              ? 'p-0'
              : loose
              ? 'p-0'
              : thin
              ? 'p-1'
              : voice || poll
                ? 'px-2.5 py-1.5'
                : 'px-2.5 pt-[5px] pb-[7px]', // Letters sit low in their line
          )}
        >
          {grownFrom && (
            <span
              data-was-typing=""
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 z-10 flex items-end justify-start rounded-[10px] bg-in px-2.5"
              style={{ width: grownFrom.width, height: grownFrom.height }}
            >
              <span className="flex w-full items-center justify-center" style={{ height: TYPING_BOX.height }}>
                <TypingMarks state={grownFrom.state} />
              </span>
            </span>
          )}
          {tail && !(loose && !quote) && <Tail fromMe={fromMe} />}
          <div key={deleted ? 'gone' : 'here'} className={cn(changed.current && 'content-in', (wide || link) && 'w-[340px] max-w-full')}>
            <div
              className={cn(
                wide && above && 'px-1 pt-1',
                wide && above && !quote && 'pb-1',
                // What it answers has a small bubble of its own: a long message must not make the sticker's wide
                loose && quote && 'mb-1 w-[240px] max-w-full rounded-[10px] px-1 pt-1 pb-px',
                loose && quote && (fromMe ? 'ms-auto bg-out' : 'bg-in'),
                loose && quote && tail && (fromMe ? 'rounded-tr-none' : 'rounded-tl-none'),
              )}
            >
            {named && (
              <p
                className={cn('truncate text-[14px] leading-5 font-semibold', (wide || thin) && 'px-1.5', !message.forwarded && boxed)}
                style={{ color: nameColour(colourGroup(message), message.senderId, dark) }}
              >
                <button
                  type="button"
                  onClick={() => useLannerStore.getState().setPersonCard({ id: message.senderId, name: message.senderName ?? '' })}
                  className="focus-ring max-w-full truncate rounded-sm align-top underline-offset-2 hover:underline"
                >
                  <bdi>{message.senderName}</bdi>
                </button>
              </p>
            )}

            {message.forwarded && !deleted && (
              <p className={cn('flex items-center gap-1 text-[12px] leading-5 text-(--meta)', (wide || thin) && 'px-1.5', boxed)}>
                <Forward size={13} strokeWidth={2} aria-hidden="true" />
                Forwarded
              </p>
            )}

            {quote && (
              <button
                type="button"
                onClick={() =>
                  message.quoted ? onOpenMessage?.(quote.chatId, quote.id) : onJumpToMessage?.(quote.id)
                }
                aria-label={`Go to the message this answers: ${quoteText}`}
                // Asks for 240 px at most, and fills what the answer itself is wide: a long message quoted must not stretch a short one
                className={cn('focus-ring-in mb-1 flex min-w-full items-center gap-2 overflow-hidden rounded-lg bg-inset text-start', loose ? 'max-w-full' : 'max-w-[240px]')}
              >
                {/* Starts where the name over it and the answer under it start */}
                <span className="min-w-0 flex-1 px-1.5 py-1.5">
                  <span
                    className="block truncate text-[12px] font-semibold"
                    style={{
                      color: quote.fromMe
                        ? 'var(--c-green-text)'
                        : `color-mix(in srgb, ${nameColour(colourGroup(message), quote.senderId, dark)}, black var(--deeper, 0%))`,
                    }}
                  >
                    <bdi>{quote.fromMe ? 'You' : quote.senderName}</bdi>
                    {quote.chatId === STATUS_CHAT && ' · Status'}
                  </span>
                  <bdi
                    dir={quoteDir.dir}
                    lang={quoteDir.lang}
                    className="block truncate text-left text-[14px] leading-5 text-(--meta)"
                  >
                    {quoteText}
                  </bdi>
                </span>
                {!quote.deleted && quote.media && (quote.media.thumbUrl || (quote.media.kind !== 'document' && quote.media.fullUrl)) && (
                  <span className="relative min-h-12 w-12 shrink-0 self-stretch overflow-hidden">
                    <Still
                      kind={quote.media.kind}
                      thumbUrl={quote.media.thumbUrl}
                      url={quote.media.fullUrl}
                      sizeBytes={quote.media.sizeBytes}
                      className={cn(quote.media.kind === 'sticker' && 'object-contain p-1', quote.media.kind === 'document' && 'object-top')}
                    />
                  </span>
                )}
              </button>
            )}
            </div>

            {link && <LinkCard link={link} />}

            {photo && (
              <div className="photo-edge relative">
                <div
                  className={cn(
                    'relative overflow-hidden bg-inset',
                    !above && 'rounded-t-[10px]',
                    !text && 'rounded-b-[10px]',
                  )}
                >
                  {gif && <Gif media={gif} />}
                  {image && (
                    <button
                      type="button"
                      data-photo-id={image.mediaId}
                      onClick={() => setLightboxMediaId(image.mediaId)}
                      aria-label={`${video ? 'Play video' : 'Open photo'}${image.caption ? `: ${image.caption}` : ''}`}
                      className="focus-ring-in relative block w-full"
                      style={{ aspectRatio: `${image.width || 4} / ${image.height || 3}`, maxHeight: 420 }}
                    >
                      <Still
                        kind={image.kind}
                        thumbUrl={image.thumbUrl}
                        url={image.fullUrl}
                        previewUrl={image.previewUrl}
                        sizeBytes={image.sizeBytes}
                      />
                      {video && <VideoMark durationMs={image.durationMs} />}
                    </button>
                  )}
                  <Focus id={message.id} way={way} picture={(image ?? gif)?.thumbUrl} />
                  {/* The bubble's own colour can't light up behind a photo */}
                  <span
                    aria-hidden="true"
                    className="fade pointer-events-none absolute inset-0 bg-green/35"
                    style={{ opacity: highlighted ? 1 : 0 }}
                  />
                </div>
                {!text && (
                  <span
                    className="pointer-events-none absolute right-1.5 bottom-1.5 flex rounded-full bg-black/60 px-1.5 py-[3px]"
                    style={{ '--meta': '#fff', '--c-read': '#6cc3f7' } as React.CSSProperties}
                  >
                    {meta}
                  </span>
                )}
              </div>
            )}

            {loose && (
              <div className={cn('flex flex-col', fromMe ? 'items-end' : 'items-start')}>
                {round ? <RoundVideo message={message} media={round} way={way} /> : <Sticker message={message} media={loose} />}
                <span
                  className={cn('mt-0.5 flex items-center rounded-full px-1.5 py-[3px]', fromMe ? 'bg-out' : 'bg-in')}
                >
                  {round?.durationMs ? <span className="me-1.5 text-[11px] leading-none text-(--meta) tabular-nums">{formatDuration(round.durationMs)}</span> : null}
                  {meta}
                </span>
              </div>
            )}

            {page && (
              <div>
                <a
                  href={page.fullUrl}
                  download={page.fileName}
                  onClick={(e) => press(e, page.fullUrl, page.fileName)}
                  // The name under it is the same thing to press
                  tabIndex={-1}
                  aria-hidden="true"
                  title={opens || reads ? 'Open' : 'Save'}
                  className={cn('relative block overflow-hidden border-b border-line bg-inset', !above && 'rounded-t-[10px]')}
                >
                  <img
                    src={page.thumbUrl}
                    alt=""
                    draggable={false}
                    // The top of a page says the most
                    className="block w-full object-cover object-top"
                    style={{ aspectRatio: Math.max(1.5, (page.width || 3) / (page.height || 4)) }}
                  />
                  <span
                    className="fade pointer-events-none absolute inset-0 bg-green/35"
                    style={{ opacity: highlighted ? 1 : 0 }}
                  />
                </a>
                <div className="flex items-center gap-2.5 ps-2.5">
                  <span className="shrink-0 rounded-full bg-inset">{saveButton(page.fullUrl, page.fileName)}</span>
                  <a
                    href={page.fullUrl}
                    download={page.fileName}
                    onClick={(e) => press(e, page.fullUrl, page.fileName)}
                    aria-busy={saving}
                    title={opens || reads ? 'Open' : 'Save'}
                    className="focus-ring-in min-w-0 flex-1 rounded-[10px] py-2.5 pe-2.5"
                  >
                    <bdi data-find className="line-clamp-2 text-[14px] leading-5 font-semibold break-words">{fileTitle(page.fileName, page.mimeType)}</bdi>
                    <span className={cn('block truncate text-[12px] leading-[18px] text-(--meta) tabular-nums', !text && 'pe-24')}>
                      <Facts id={message.id} way={way} name={page.fileName} size={page.sizeBytes} pages={page.pageCount} />
                    </span>
                  </a>
                </div>
              </div>
            )}

            {file && !page && sound && (
              <Voice
                message={message}
                file={{ facts: <Facts id={message.id} way={way} name={file.fileName} size={file.sizeBytes} />, save: saveButton(file.fullUrl, fileTitle(file.fileName, file.mimeType)) }}
              />
            )}
            {file && !page && !sound && (
              <div className="flex w-[300px] max-w-full min-w-full items-center rounded-lg bg-inset">
              <a
                href={file.fullUrl}
                download={file.fileName}
                onClick={(e) => press(e, file.fullUrl, file.fileName)}
                aria-busy={saving}
                title={opens || reads ? 'Open' : 'Save'}
                className="focus-ring-in flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2.5"
              >
                <FileText size={26} strokeWidth={1.5} aria-hidden="true" className="shrink-0 text-(--meta)" />
                <span className="min-w-0 flex-1">
                  <bdi data-find className="line-clamp-2 text-[14px] leading-5 font-semibold break-words">{fileTitle(file.fileName, file.mimeType)}</bdi>
                  <span className="text-[12px] text-(--meta) tabular-nums"><Facts id={message.id} way={way} name={file.fileName} size={file.sizeBytes} pages={file.pageCount} /></span>
                </span>
                {!opens && !reads && <SaveMark id={message.id} way={way} busy={saving} label className="text-(--meta)" />}
              </a>
              {(opens || reads) && <span className="flex pe-2">{saveButton(file.fullUrl, file.fileName)}</span>}
              </div>
            )}

            {voice && (
              // Under a quote the bubble's own edge is thinner
              <div className={cn(quote && 'px-1.5 pt-0.5 pb-1')}>
                <Voice message={message} meta={text ? undefined : meta} />
              </div>
            )}
            {poll && <Poll message={message} />}

            {once ? (
              <div className="flex items-center gap-2.5 py-0.5 text-[14px] leading-5">
                {way ? <Ring id={message.id} way={way} /> : <Once size={24} className="shrink-0 text-(--meta)" />}
                <span className="min-w-0 flex-1">
                  <span className="block">{onceWords(once)}</span>
                  {!fromMe && <span className="block text-[13px] leading-[18px] text-(--meta)">Open it on your phone</span>}
                </span>
                <span className="self-end">{meta}</span>
              </div>
            ) : deleted ? (
              <div className="flex items-baseline gap-2 text-[14px] leading-[21px] text-(--meta)">
                <Ban size={15} strokeWidth={1.75} aria-hidden="true" className="shrink-0 self-center" />
                <span className="flex-1 italic">{messagePreview(message)}</span>
                {takenBack && !selecting && canWriteIn(message.chatId) && (
                  <button
                    type="button"
                    onClick={() => {
                      void useLannerStore.getState().bringBack(message);
                      focusMessageBox();
                    }}
                    className="content-in press focus-ring-in -my-1 rounded-md px-1.5 py-1 font-semibold whitespace-nowrap text-green-text hover:bg-hover"
                  >
                    {takenBack.kind === 'text' ? 'Write again' : 'Send again'}
                  </button>
                )}
                {meta}
              </div>
            ) : text ? (
              <TextWithTime
                text={text}
                onReadMore={readMore}
                mentions={mentions}
                dir={dir}
                big={bigEmoji}
                inset={wide ? 'photo' : thin ? 'quote' : undefined}
                meta={meta}
                edited={Boolean(message.editedAt)}
                starred={message.isStarred}
                pinned={Boolean(message.isPinned)}
                fromMe={fromMe}
              />
            ) : (
              page ? (
                // On the line with the size, but not inside the link
                <p className="pointer-events-none relative -mt-[27px] flex h-[27px] items-start justify-end px-2.5 [&_button]:pointer-events-auto">
                  {meta}
                </p>
              ) : (
                (file || poll) && <p className={cn('flex justify-end', thin ? 'px-1.5 pt-1 pb-0.5' : 'mt-1.5')}>{meta}</p>
              )
            )}
          </div>

          {touched.current ? (
            <AnimatePresence>
              {(near || menu) && !selecting && (
                <SideButtons
                  key="side"
                  fromMe={fromMe}
                  onReact={(e) => setMenu({ at: pointBelow(e.currentTarget, e.detail === 0), reactOnly: true })}
                  onForward={once ? undefined : () => useLannerStore.getState().setForwarding([message])}
                />
              )}
            </AnimatePresence>
          ) : null}
        </div>

        {fromMe && message.status === 'failed' && !deleted && (
          <span className="mt-1 flex items-center gap-1.5 text-[13px] text-danger">
            <AlertCircle size={15} strokeWidth={2} aria-hidden="true" />
            Not sent
            <button
              type="button"
              onClick={() => void useLannerStore.getState().resendMessage(message.chatId, message.id)}
              className="press focus-ring rounded-md px-1.5 py-1 font-semibold text-ink underline decoration-current/40 underline-offset-2 hover:decoration-current"
            >
              Try again
            </button>
          </span>
        )}
        <Reactions message={message} hidden={Boolean(deleted)} />
        {touched.current && (
          <MessageMenu
            message={message}
            at={menu?.at ?? null}
            reactOnly={lastMenu.current.reactOnly}
            link={lastMenu.current.link}
            onClose={closeMenu}
          />
        )}
      </div>
      {wasSelecting.current && (
        <AnimatePresence>
          {selecting && !deleted && (
            <Pop key="tick" className="absolute -inset-x-2 -inset-y-0.5 z-20">
              <button
                type="button"
                role="checkbox"
                aria-checked={chosen}
                aria-label={`Select: ${messagePreview(message)}`}
                onClick={() => toggleSelected(message.id)}
                className="focus-ring-in flex h-full w-full cursor-default items-center rounded-lg ps-2 hover:bg-ink/4"
              >
                <span aria-hidden="true" className="fade pointer-events-none absolute inset-0 rounded-lg bg-green/12" style={{ opacity: chosen ? 1 : 0 }} />
                <span className={cn('flex h-5 w-5 items-center justify-center rounded-full border-2 bg-bg', chosen ? 'border-green' : 'border-ink3')}>
                  <span
                    className="travel flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-green text-green-ink"
                    style={{ opacity: chosen ? 1 : 0, transform: chosen ? 'none' : 'scale(0.4)' }}
                  >
                    <Check size={13} strokeWidth={3} aria-hidden="true" />
                  </span>
                </span>
              </button>
            </Pop>
          )}
        </AnimatePresence>
      )}
    </article>
  );
}

/**
 * The time sits at the end of the last line when there is room for it. Left to
 * right, an invisible copy of its width keeps the words out of its corner; right
 * to left, the last line ends on the other side, so the time gets its own.
 */
function TextWithTime({
  text,
  onReadMore,
  mentions,
  dir,
  big,
  inset,
  meta,
  edited,
  starred,
  pinned,
  fromMe,
}: {
  text: string;
  /** There is more of it than this. */
  onReadMore?: () => void;
  mentions?: MessageRecord['mentions'];
  dir: ReturnType<typeof getBidiProps>;
  big: boolean;
  /** What is over it in the bubble. */
  inset?: 'photo' | 'quote';
  meta: React.ReactNode;
  edited: boolean;
  starred: boolean;
  pinned: boolean;
  fromMe: boolean;
}) {
  const rtl = dir.dir === 'rtl';
  const width = 38 + (fromMe ? 21 : 0) + (edited ? 38 : 0) + (starred ? 16 : 0) + (pinned ? 15 : 0);
  return (
    <div
      className={cn(
        'relative',
        inset === 'quote' && 'px-1.5 pt-0.5 pb-0.5',
        inset === 'photo' && 'px-2.5 pt-1.5 pb-[7px]',
        rtl && 'flex flex-wrap items-end justify-end gap-x-2.5',
      )}
    >
      <p
        dir={dir.dir}
        lang={dir.lang}
        className={cn(
          'own-ink min-w-0 break-words whitespace-pre-wrap select-text',
          big ? 'text-[34px] leading-[44px]' : 'text-[15px] leading-[21px]',
          rtl ? 'flex-auto text-right' : 'text-left',
        )}
      >
        <span data-text>{renderText(text, mentions)}</span>
        {onReadMore && (
          <>
            {'… '}
            <button
              type="button"
              dir="ltr"
              onClick={(e) => {
                e.stopPropagation();
                onReadMore();
              }}
              className="focus-ring rounded-sm font-semibold text-(--c-link) select-none hover:underline"
            >
              Read more
            </button>
          </>
        )}
        {!rtl && <span aria-hidden="true" className="inline-block h-3" style={{ width }} />}
      </p>
      <span className={rtl ? 'mb-px translate-y-px' : cn('absolute', inset === 'photo' ? 'right-2.5 bottom-[5px]' : inset ? 'right-1.5 bottom-0' : 'right-0 -bottom-0.5')}>
        {meta}
      </span>
    </div>
  );
}

/** Beside the bubble, never on it: two small buttons that come out from behind its edge. */
function SideButtons({
  fromMe,
  onReact,
  onForward,
}: {
  fromMe: boolean;
  onReact: (e: React.MouseEvent<HTMLButtonElement>) => void;
  onForward?: () => void;
}) {
  const { ref } = usePopPresence<HTMLDivElement>(`translateX(${fromMe ? 14 : -14}px) scale(0.9)`);
  const button =
    'press focus-ring flex h-8 w-8 items-center justify-center rounded-full bg-in text-ink2 hover:text-ink';
  return (
    <div
      className={cn(
        'absolute inset-y-0 z-10 flex items-center',
        fromMe ? 'right-full pe-3' : 'left-full ps-3',
      )}
    >
      <div ref={ref} className={cn('flex gap-1', fromMe && 'flex-row-reverse')}>
        <button type="button" aria-label="React to message" title="React" onClick={onReact} className={button}>
          <SmilePlus size={17} strokeWidth={1.75} aria-hidden="true" />
        </button>
        {onForward && (
          <button type="button" aria-label="Forward message" title="Forward" onClick={onForward} className={button}>
            <Forward size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

function StarMark({ on, live }: { on: boolean; live: boolean }) {
  const slowMo = useLannerStore((s) => s.slowMo);
  const star = on && (
    <motion.span
      key="star"
      initial={live ? { opacity: 0, scale: 0.2, rotate: -70 } : false}
      animate={{ opacity: 1, scale: 1, rotate: 0 }}
      exit={{ opacity: 0, scale: 0.2, rotate: -70, transition: scaleTransitionForSlowMo(EXIT, slowMo) }}
      transition={scaleTransitionForSlowMo(SPRING_BOUNCE, slowMo)}
      className="inline-flex text-star"
    >
      <Star size={11} strokeWidth={2} fill="currentColor" aria-hidden="true" />
      <span className="sr-only">Starred</span>
    </motion.span>
  );
  return live ? <AnimatePresence initial={false}>{star}</AnimatePresence> : star || null;
}

/** Half on the bubble, half below it. */
export function Reactions({ message, hidden }: { message: MessageRecord; hidden: boolean }) {
  const see = (emoji?: string) =>
    useLannerStore.getState().setReactedTo({ chatId: message.chatId, messageId: message.id, emoji });
  const slowMo = useLannerStore((s) => s.slowMo);
  const all = useMemo(() => groupReactions(message.reactions), [message.reactions]);
  const groups = shownReactions(all, 5);
  const had = useRef(false);
  const show = !hidden && groups.length > 0;
  if (show) had.current = true;
  if (!had.current) return null;
  return (
    <div className={cn('relative z-[5] flex gap-1 px-2', show && '-mt-1.5 pb-0.5')}>
      <AnimatePresence initial={false} mode="popLayout">
        {show &&
          groups.map(({ emoji, count, names }) => (
            <motion.button
              key={emoji}
              type="button"
              initial={{ opacity: 0, scale: 0.3 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.3, transition: scaleTransitionForSlowMo(EXIT, slowMo) }}
              transition={scaleTransitionForSlowMo(SPRING_BOUNCE, slowMo)}
              onClick={() => see(emoji)}
              aria-haspopup="dialog"
              aria-label={`${emoji} from ${shortNames(names)}. See who reacted`}
              title={shortNames(names)}
              className="focus-ring flex h-6 items-center gap-1 rounded-full border-2 border-bg bg-in px-1.5 text-[14px] leading-none text-ink2"
            >
              <span>{emoji}</span>
              {count > 1 && <span className="text-[12px] font-semibold tabular-nums">{count}</span>}
            </motion.button>
          ))}
        {show && all.length > groups.length && (
          <motion.button
            key="more"
            type="button"
            initial={{ opacity: 0, scale: 0.3 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.3, transition: scaleTransitionForSlowMo(EXIT, slowMo) }}
            transition={scaleTransitionForSlowMo(SPRING_BOUNCE, slowMo)}
            onClick={() => see()}
            aria-haspopup="dialog"
            aria-label={`${all.length - groups.length} more. See who reacted`}
            className="focus-ring flex h-6 items-center rounded-full border-2 border-bg bg-in px-1.5 text-[12px] leading-none font-semibold text-ink2 tabular-nums"
          >
            +{all.length - groups.length}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Voice({ message, meta, file }: { message: MessageRecord; meta?: React.ReactNode; file?: { facts: React.ReactNode; save: React.ReactNode } }) {
  // Plain values for this message: another note playing must not render it
  const active = useLannerStore((s) => s.voicePlayback.activeMessageId === message.id);
  const playing = useLannerStore(
    (s) => s.voicePlayback.activeMessageId === message.id && s.voicePlayback.isPlaying,
  );
  const progress = useLannerStore((s) =>
    s.voicePlayback.activeMessageId === message.id ? s.voicePlayback.progress : 0,
  );
  const since = useLannerStore((s) =>
    s.voicePlayback.activeMessageId === message.id ? s.voicePlayback.since : null,
  );
  const speed = useLannerStore((s) => voiceSpeedOf(s, message));
  const { toggleVoicePlayback, playVoiceNote, seekVoiceNote, cycleVoiceSpeed, setVoiceInView } =
    useLannerStore.getState();

  // Out of sight, the player takes over
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const list = el?.closest<HTMLElement>('[role="log"]');
    if (!active || !el) return;
    if (!list || typeof IntersectionObserver === 'undefined') {
      setVoiceInView(message.id);
    } else {
      // The header and the message box lie over the list
      const { scrollPaddingTop: top, scrollPaddingBottom: bottom } = getComputedStyle(list);
      const watch = new IntersectionObserver(
        ([entry]) => setVoiceInView(entry!.isIntersecting ? message.id : null),
        { root: list, rootMargin: `-${parseFloat(top) || 0}px 0px -${parseFloat(bottom) || 0}px 0px`, threshold: 0.4 },
      );
      watch.observe(el);
      return () => {
        watch.disconnect();
        if (useLannerStore.getState().voiceInView === message.id) setVoiceInView(null);
      };
    }
    return () => setVoiceInView(null);
  }, [active, message.id, setVoiceInView]);
  const voice = soundIn(message);
  // While it plays its real length is known
  const lasts = useLannerStore((s) => (s.voicePlayback.activeMessageId === message.id ? s.voicePlayback.note?.voiceNote?.durationMs : undefined)) ?? voice?.durationMs ?? 0;
  const bars = useMemo(() => resampleWaveform(voice?.waveform ?? [], 34), [voice?.waveform]);
  const coming = useLannerStore((s) => comingOf(s, message.id));
  const way: Way = message.fromMe && message.status === 'sending' ? 'out' : typeof coming === 'number' && coming < 100 ? 'in' : undefined;
  const failed = message.status === 'failed' || coming === null;
  const seek = (ratio: number) => {
    if (!active) playVoiceNote(message.id);
    seekVoiceNote(ratio);
  };
  if (file) {
    return (
      <div ref={ref}>
        <AudioFile
          id={message.id}
          name={message.media?.fileName ?? ''}
          facts={file.facts}
          save={file.save}
          durationMs={lasts}
          fromMe={message.fromMe}
          isActive={active}
          isPlaying={playing}
          storeProgress={progress}
          since={since}
          speed={speed}
          way={way}
          onTogglePlay={() => toggleVoicePlayback(message.id)}
          onSeek={seek}
          onCycleSpeed={() => cycleVoiceSpeed(message)}
        />
      </div>
    );
  }
  return (
    <div ref={ref}>
      <VoiceNote
        fromMe={message.fromMe}
        durationMs={lasts}
        waveformBars={bars}
        isActive={active}
        isPlaying={playing}
        storeProgress={progress}
        since={since}
        speed={speed}
        metadata={meta}
        id={message.id}
        way={way}
        failed={failed}
        onTogglePlay={() => toggleVoicePlayback(message.id)}
        onSeek={seek}
        onCycleSpeed={() => cycleVoiceSpeed(message)}
      />
    </div>
  );
}
