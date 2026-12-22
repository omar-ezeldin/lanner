import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Recorder } from '@/lib/recorder';

export interface ListenBack {
  playing: boolean;
  /** 0 to 1, read in every frame. */
  place: () => number;
  toggle: () => void;
  stop: () => void;
  seek: (ratio: number) => void;
}

/** Enough for a voice, and half the memory. */
const RATE = 24_000;

/** The stretches one after the other, as plain sound. */
async function joined(pieces: Blob[]): Promise<AudioBuffer> {
  const studio = new OfflineAudioContext(1, 1, RATE);
  const parts: AudioBuffer[] = [];
  for (const piece of pieces) {
    // Paused again at once: nothing in it
    const part = piece.size > 0 ? await studio.decodeAudioData(await piece.arrayBuffer()).catch(() => null) : null;
    if (part) parts.push(part);
  }
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  if (length === 0) throw new Error('Nothing to hear');
  const all = studio.createBuffer(1, length, RATE);
  let at = 0;
  for (const part of parts) {
    all.copyToChannel(part.getChannelData(0), 0, at);
    at += part.length;
  }
  return all;
}

/**
 * The recording so far, heard before it is sent. It plays from a copy, never into
 * the recording. `on` while the recording is paused: anything else lets go of it.
 */
export function useListenBack(recorder: Recorder | null, on: boolean, onFail: () => void): ListenBack {
  const [playing, setPlaying] = useState(false);
  /**
   * The copy as plain sound. An audio element would learn the length of an unfinished
   * recording only while it plays, and jump to the wrong place until then.
   */
  const copy = useRef<AudioBuffer | null>(null);
  const voice = useRef<AudioBufferSourceNode | null>(null);
  const at = useRef({ ratio: 0, since: null as number | null });
  /** Counts what was asked for, so that a sound that is ready late stays quiet. */
  const turn = useRef(0);

  const lengthMs = useCallback(() => (copy.current?.duration ?? 1) * 1000, []);
  const place = useCallback(() => {
    const { ratio, since } = at.current;
    return since === null ? ratio : Math.min(1, ratio + (performance.now() - since) / lengthMs());
  }, [lengthMs]);
  const hush = useCallback(() => {
    voice.current?.stop();
    voice.current?.disconnect();
    voice.current = null;
  }, []);
  const halt = useCallback(
    (ratio: number) => {
      turn.current += 1;
      hush();
      at.current = { ratio, since: null };
      setPlaying(false);
    },
    [hush],
  );

  const playFrom = useCallback(
    async (ratio: number) => {
      if (!recorder) return;
      const mine = (turn.current += 1);
      hush();
      setPlaying(true);
      at.current = { ratio, since: null };
      try {
        const out = recorder.speaker;
        // Without a loudspeaker it never starts, and doesn't say so
        if (out.state === 'suspended') {
          await Promise.race([
            out.resume(),
            new Promise((_, fail) => window.setTimeout(() => fail(new Error('No sound here')), 2000)),
          ]);
        }
        if (!copy.current) {
          const decoded = await joined(await recorder.sound());
          if (mine !== turn.current) return;
          copy.current = decoded;
        }
        if (mine !== turn.current) return;
        const source = out.createBufferSource();
        source.buffer = copy.current;
        source.connect(out.destination);
        source.start(0, ratio * copy.current.duration);
        voice.current = source;
        at.current = { ratio, since: performance.now() };
      } catch {
        if (mine !== turn.current) return;
        halt(0);
        onFail();
      }
    },
    [halt, hush, onFail, recorder],
  );

  // The end, by the recording's own clock
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => place() >= 1 && halt(0), 50);
    return () => window.clearInterval(id);
  }, [halt, place, playing]);

  // Going on, sent, thrown away, another chat
  useEffect(() => {
    if (!on) return;
    return () => {
      halt(0);
      copy.current = null;
    };
  }, [halt, on, recorder]);

  return useMemo(
    () => ({
      playing,
      place,
      toggle: () => (playing ? halt(place()) : void playFrom(place() >= 1 ? 0 : place())),
      stop: () => halt(place()),
      seek: (ratio) => {
        const to = Math.max(0, Math.min(1, ratio));
        if (playing) void playFrom(Math.min(to, 0.999));
        else at.current = { ratio: to, since: null };
      },
    }),
    [halt, place, playFrom, playing],
  );
}
