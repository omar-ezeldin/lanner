import { X } from 'lucide-react';
import { quietNow } from '@/lib/oneSound';
import { AnimatePresence } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { VoiceNote, resampleWaveform } from '@/components/chat/VoiceNote';
import { Pop } from '@/motion/Pop';
import { soundDelayOf, soundOf, chatOf, useLannerStore, voicePlace } from '@/store/useLannerStore';

export const PLAYER_HEIGHT = 56;

let givingBack = 0;

/**
 * Plays what the store says, whatever is on screen. It draws nothing: the bubble
 * and the player are two views of the same place in the same message.
 */
export function VoiceSound() {
  const { note, isPlaying, progress, since, speed, moved } = useLannerStore((s) => s.voicePlayback);
  const url = soundOf(note?.voiceNote?.url);
  const durationMs = note?.voiceNote?.durationMs ?? 0;
  // With its address: right after a change this is still the sound of the message before
  const [loaded, setLoaded] = useState<{ url: string; sound: HTMLAudioElement } | null>(null);
  const audio = loaded && loaded.url === url ? loaded.sound : null;

  useEffect(() => {
    if (!url) return;
    const sound = new Audio(url);
    setLoaded({ url, sound });
    const { holdVoiceNote, voiceLasts, voiceGoesOn, finishVoiceNote, stopVoiceNote, showNotice } = useLannerStore.getState();
    // "playing" comes a moment before anything is heard: the bar starts with the first sound,
    // or it would step back when that comes. In headphones without a wire that is later still
    let frame = 0;
    let late = 0;
    const heard = () => sound.currentTime * 1000 - soundDelayOf(useLannerStore.getState()) * sound.playbackRate;
    const on = () => {
      cancelAnimationFrame(frame);
      const from = sound.currentTime;
      const wait = soundDelayOf(useLannerStore.getState());
      let moved = 0;
      const look = () => {
        if (sound.paused || sound.ended) return;
        if (!moved && sound.currentTime !== from) moved = performance.now();
        if (!moved || performance.now() - moved < wait) frame = requestAnimationFrame(look);
        else voiceGoesOn(Math.max(0, heard()));
      };
      look();
    };
    // Four times a second the sound says where it is. The bar goes by the clock in between
    const check = () => {
      const { voicePlayback: v } = useLannerStore.getState();
      const should = voicePlace(v) * (v.note?.voiceNote?.durationMs ?? 0);
      if (v.since !== null && !sound.paused && !sound.seeking && Math.abs(should - heard()) > 30) voiceGoesOn(Math.max(0, heard()));
    };
    const failed = () => {
      stopVoiceNote();
      showNotice('This voice message couldn’t be loaded. It may be gone from your phone.');
    };
    // The headphones still say the end of it
    const ended = () => {
      late = window.setTimeout(finishVoiceNote, soundDelayOf(useLannerStore.getState()));
    };
    const long = () => {
      if (Number.isFinite(sound.duration)) voiceLasts(Math.round(sound.duration * 1000));
    };
    sound.addEventListener('durationchange', long);
    sound.addEventListener('playing', on);
    sound.addEventListener('seeked', on);
    sound.addEventListener('timeupdate', check);
    sound.addEventListener('waiting', holdVoiceNote);
    sound.addEventListener('ended', ended);
    sound.addEventListener('error', failed);
    return () => {
      cancelAnimationFrame(frame);
      sound.removeEventListener('durationchange', long);
      sound.removeEventListener('playing', on);
      sound.removeEventListener('seeked', on);
      sound.removeEventListener('timeupdate', check);
      sound.removeEventListener('waiting', holdVoiceNote);
      sound.removeEventListener('ended', ended);
      window.clearTimeout(late);
      sound.removeEventListener('error', failed);
      sound.pause();
      setLoaded(null);
    };
  }, [url]);

  useEffect(() => {
    if (!audio) return;
    // Only a hand moves the sound. The bar follows it and never the other way round: WhatsApp gives whole seconds, so the
    // bar is full a moment before the sound ends, and putting it "right" there played that moment twice
    const { voicePlayback: v } = useLannerStore.getState();
    const at = (voicePlace(v) * (v.note?.voiceNote?.durationMs ?? 0)) / 1000;
    if (Math.abs(audio.currentTime - at) > 0.02) {
      audio.currentTime = at;
      if (soundDelayOf(useLannerStore.getState())) useLannerStore.getState().holdVoiceNote();
    }
  }, [audio, moved]);

  useEffect(() => {
    if (!audio) return;
    audio.playbackRate = speed;
    if (!isPlaying) return audio.pause();
    if (audio.paused || audio.readyState < 3) useLannerStore.getState().holdVoiceNote();
    if (audio.paused) audio.play()?.catch(() => {});
  }, [audio, isPlaying, moved, speed]);

  useEffect(() => {
    if (!audio || !isPlaying) return;
    const { quietOthers } = useLannerStore.getState();
    window.clearTimeout(givingBack);
    quietOthers(true);
    const id = window.setInterval(() => quietOthers(true), 2000);
    return () => {
      window.clearInterval(id);
      // The next one may follow right away: the music must not jump up in between
      window.clearTimeout(givingBack);
      givingBack = window.setTimeout(() => quietOthers(false), 500);
    };
  }, [audio, isPlaying]);

  useEffect(() => {
    // Real sound says itself when it has ended
    if (!isPlaying || url) return;
    const left = (1 - voicePlace(useLannerStore.getState().voicePlayback)) * durationMs;
    const id = window.setTimeout(() => useLannerStore.getState().finishVoiceNote(), left / speed);
    return () => window.clearTimeout(id);
  }, [durationMs, isPlaying, note?.id, progress, since, speed, url]);

  // Deleted while it plays
  const gone = useLannerStore((s) => {
    const list = note && s.messagesByChat[note.chatId];
    if (!list) return false;
    const now = list.find((m) => m.id === note.id);
    return !now || Boolean(now.deleted);
  });
  // A call, or a photo or video in front
  const busy = useLannerStore((s) => s.call !== null || s.lightboxMediaId !== null);
  useEffect(() => {
    if (gone) useLannerStore.getState().stopVoiceNote();
    else if (busy) useLannerStore.getState().pauseVoiceNote();
  }, [busy, gone]);
  // The other way round too: a sticker or a round video ends for a call, and for a voice message
  useEffect(() => {
    if (busy || isPlaying) quietNow();
  }, [busy, isPlaying]);
  return null;
}

/** True once a playing message has left the screen, until it is back or closed. */
export function useVoicePlayerShown(chatInFront: boolean): boolean {
  const active = useLannerStore((s) => s.voicePlayback.activeMessageId);
  const playing = useLannerStore((s) => s.voicePlayback.isPlaying);
  const seen = useLannerStore((s) => s.voiceInView === s.voicePlayback.activeMessageId) && chatInFront;
  const [shown, setShown] = useState(false);
  const next = active !== null && !seen && (playing || shown);
  // A moment, so that opening its chat or the next message in a row doesn't flash it
  useEffect(() => {
    const id = window.setTimeout(() => setShown(next), next ? 120 : 0);
    return () => window.clearTimeout(id);
  }, [next]);
  return shown && active !== null;
}

/** The voice message that plays, over whatever chat is open. */
export function VoicePlayer({
  shown,
  className,
  style,
  small,
  onOpenMessage,
}: {
  shown: boolean;
  /** Little room: fewer bars. */
  small?: boolean;
  className?: string;
  style?: React.CSSProperties;
  onOpenMessage: (chatId: string, messageId: string) => void;
}) {
  return (
    <AnimatePresence>
      {shown && (
        <Pop
          key="player"
          away="translateY(-16px)"
          role="region"
          aria-label="Voice message playing"
          className={className}
          style={style}
        >
          <Playing small={small} onOpenMessage={onOpenMessage} />
        </Pop>
      )}
    </AnimatePresence>
  );
}

function Playing({
  small,
  onOpenMessage,
}: {
  small?: boolean;
  onOpenMessage: (chatId: string, messageId: string) => void;
}) {
  const playback = useLannerStore((s) => s.voicePlayback);
  // It keeps what it showed while it leaves
  const [last, setLast] = useState(playback);
  if (playback.note && playback !== last) setLast(playback);
  const { note, isPlaying, progress, since, speed } = playback.note ? playback : last;
  const chat = useLannerStore((s) => chatOf(s, note?.chatId));
  const waveform = note?.voiceNote?.waveform;
  const bars = useMemo(() => resampleWaveform(waveform ?? [], small ? 14 : 34), [small, waveform]);
  const { toggleVoicePlayback, seekVoiceNote, cycleVoiceSpeed, stopVoiceNote } = useLannerStore.getState();
  if (!note?.voiceNote) return null;
  const who = note.fromMe ? 'You' : (note.senderName ?? chat?.title ?? '');
  const where = chat && chat.title !== who ? chat.title : undefined;
  return (
    <div className="flex h-12 items-center gap-1 rounded-full bg-raised ps-1 pe-1 text-ink shadow-(--c-shadow)">
      <VoiceNote
        fromMe={false}
        durationMs={note.voiceNote.durationMs}
        waveformBars={bars}
        isActive
        isPlaying={isPlaying && playback.note !== null}
        storeProgress={progress}
        since={since}
        speed={speed}
        heading={(time) => (
          <button
            type="button"
            onClick={() => onOpenMessage(note.chatId, note.id)}
            title="Go to the message"
            aria-label={`Go to the voice message from ${who}${where ? ` in ${where}` : ''}`}
            className="focus-ring-in w-[30%] max-w-44 min-w-20 shrink-0 rounded-lg px-1.5 py-1 text-start hover:bg-hover"
          >
            <bdi className="block truncate text-[14px] leading-[18px] font-semibold">{who}</bdi>
            <span className="flex gap-1.5 text-[12px] leading-4 text-ink2">
              {time}
              {where && <bdi className="truncate">{where}</bdi>}
            </span>
          </button>
        )}
        onTogglePlay={() => toggleVoicePlayback(note.id)}
        onSeek={seekVoiceNote}
        onCycleSpeed={() => cycleVoiceSpeed(note)}
      />
      <button
        type="button"
        onClick={stopVoiceNote}
        aria-label="Stop and close"
        title="Stop and close"
        className="press focus-ring-in flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink2 hover:bg-hover hover:text-ink"
      >
        <X size={19} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  );
}
