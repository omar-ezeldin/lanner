/** One measurement of the voice, and one bar in the line, for each of these. */
export const SLOT_MS = 80;
const BUCKETS = 48;

export interface Take {
  url: string;
  mimeType: string;
  durationMs: number;
  waveform: number[];
}

export interface Recorder {
  /** How long it is so far, without the pauses. */
  time: () => number;
  /** True while it listens. */
  live: () => boolean;
  /** How loud it was, 0 to 1, one for each slot so far. */
  levels: number[];
  /** Lets go of the microphone; `resume` goes on in the same recording. */
  pause: () => void;
  /**
   * The key was let go: pauses, but not in the middle of a word. Whoever still talks is heard to the end of the
   * word, and the noise of the key in it is made dull. False when it went on instead.
   */
  letGo: () => Promise<boolean>;
  /** Rejects when the microphone doesn't come back, and once `stop` was called. The recording stays. */
  resume: () => Promise<void>;
  /** Runs already, so that a sound starts at once. Nothing played on it gets into the recording. */
  speaker: AudioContext;
  /** What was said so far, one piece for each stretch between pauses. The recording stays as it is. */
  sound: () => Promise<Blob[]>;
  /** Lets go of the microphone and keeps what was said. */
  stop: () => Promise<Take>;
  /** Lets go of the microphone and of what was said. */
  cancel: () => void;
}

/** What to tell somebody whose microphone didn't start. */
export function whyNoMicrophone(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') return 'Lanner isn’t allowed to use the microphone. You can change that in the browser.';
  if (name === 'InvalidStateError') return 'This recording is finished. Send it, then record the rest.';
  if (name === 'NotFoundError') return 'No microphone found';
  if (name === 'NotSupportedError') return 'The browser gives no microphone to this address. It needs https.';
  return 'The microphone didn’t start. Another program may be using it.';
}

/** Quiet talk to loud talk, as the ear takes it. */
function loudness(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  const db = 20 * Math.log10(Math.sqrt(sum / samples.length) + 1e-6);
  return Math.max(0, Math.min(1, (db + 52) / 40));
}

export function summarize(levels: number[], count = BUCKETS): number[] {
  if (levels.length === 0) return Array.from({ length: count }, () => 0.1);
  return Array.from({ length: count }, (_, i) => {
    const from = Math.floor((i * levels.length) / count);
    const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / count));
    return Number(Math.max(0.1, ...levels.slice(from, to)).toFixed(2));
  });
}

const GRANTED = 'lanner.mic-granted';
/** True once it worked here: only then asking for it can't bring up a question. */
export function microphoneKnown(): boolean {
  try {
    return localStorage.getItem(GRANTED) === '1';
  } catch {
    return false;
  }
}

async function openMicrophone(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('No microphone here', 'NotSupportedError');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  try {
    localStorage.setItem(GRANTED, '1');
  } catch {
    // Then the first moment of a recording is asked for later, nothing more
  }
  return stream;
}

let ready: MediaStream | null = null;
let readyTurn = 0;
/**
 * Holds the microphone open, so that a recording starts with the first word: opening it takes Windows about 300 ms.
 * Nothing is recorded or kept by this. Rejects when there is none.
 */
export async function keepMicrophone(on: boolean): Promise<void> {
  const mine = (readyTurn += 1);
  if (!on) {
    ready?.getTracks().forEach((t) => t.stop());
    ready = null;
    return;
  }
  const stream = await openMicrophone();
  if (mine !== readyTurn) return stream.getTracks().forEach((t) => t.stop());
  ready?.getTracks().forEach((t) => t.stop());
  ready = stream;
}

/** The key or the button that starts it is heard this long, by a microphone beside it. */
const PRESS_MS = 150;
/** The sound is taken this much later than it is made, so that letting go of the key comes after the end. */
const RELEASE_MS = 100;
/** Louder than this just before letting go, somebody is still talking (`loudness`). */
const TALKING = 0.25;
/** The key itself is heard this long after it was let go: that says nothing about the voice. */
const KEY_MS = 120;
/** A gap this long is the end. Inside a word there are shorter ones, before a "t" or a "k". */
const GAP_MS = 160;
/** Something else is loud, or somebody talks on: it ends all the same. */
const LAST_WORD_MS = 1200;
const LISTEN_MS = 20;

/**
 * Says when the last word is over. `loudest` is the voice before the key was let go; a room with a fan or music in it is
 * never silent, so quiet means: far below that.
 */
export function lastWordEnds(loudest: number): (sinceLetGo: number, level: number) => boolean {
  const quiet = Math.max(TALKING, loudest - 0.4);
  let gapSince: number | null = null;
  return (at, level) => {
    if (at >= LAST_WORD_MS) return true;
    if (at < KEY_MS) return false;
    if (level > quiet) gapSince = null;
    else gapSince ??= at;
    return gapSince !== null && at - gapSince >= GAP_MS;
  };
}
/** Waits until what arrives was said after the press. */
const pressOver = async (pressed: number) => {
  const left = pressed + PRESS_MS + RELEASE_MS - performance.now();
  if (left > 0) await new Promise((go) => setTimeout(go, left));
};

/** An opened microphone gives plain silence at first, usually a moment only. */
const MOST_SILENCE_MS = 1200;
async function firstSound(ear: AnalyserNode, stop: () => boolean): Promise<void> {
  const heard = new Float32Array(ear.fftSize);
  const until = performance.now() + MOST_SILENCE_MS;
  while (!stop() && performance.now() < until) {
    ear.getFloatTimeDomainData(heard);
    if (heard.some((v) => v !== 0)) return;
    await new Promise((go) => setTimeout(go, 10));
  }
}

/**
 * Asks for the microphone the first time. The sound stays on this computer until it is sent.
 * Ready once something is heard: what is said before that would be missing without a word.
 */
export async function startRecording(dropped?: AbortSignal): Promise<Recorder> {
  if (typeof MediaRecorder === 'undefined') throw new DOMException('No microphone here', 'NotSupportedError');
  const pressed = performance.now();
  /** Whether it was open already, and hears at once. */
  let warm = false;
  const listen = async () => {
    const track = ready?.getAudioTracks()[0];
    warm = track?.readyState === 'live';
    return warm ? new MediaStream([track!.clone()]) : openMicrophone();
  };
  let stream: MediaStream | null = await listen();
  let voice: MediaStreamAudioSourceNode | null = null;
  let context: AudioContext | undefined;
  const letGo = () => {
    voice?.disconnect();
    voice = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  };
  try {
    const mimeType = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4'].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    // Recorded through this, so that the microphone can go and come back in between
    const sound = new AudioContext();
    context = sound;
    const mix = sound.createMediaStreamDestination();
    // Two channels by itself, and iPhones don't play a voice message that has two
    mix.channelCount = 1;
    mix.channelCountMode = 'explicit';
    const later = sound.createDelay(1);
    later.delayTime.value = RELEASE_MS / 1000;
    // Open wide, but for the moment of the key
    const dull = sound.createBiquadFilter();
    const soft = sound.createGain();
    const OPEN = Math.min(20_000, sound.sampleRate / 2);
    dull.type = 'lowpass';
    dull.frequency.value = OPEN;
    later.connect(dull).connect(soft).connect(mix);
    const ear = sound.createAnalyser();
    ear.fftSize = 2048;
    const plug = () => {
      voice = sound.createMediaStreamSource(stream!);
      voice.connect(ear);
      voice.connect(later);
    };
    plug();
    if (!warm) await firstSound(ear, () => dropped?.aborted ?? false);
    await pressOver(pressed);
    dropped?.throwIfAborted();
    const media = new MediaRecorder(mix.stream, { mimeType });
    const parts: Blob[] = [];
    media.ondataavailable = (e) => {
      if (e.data.size > 0) parts.push(e.data);
    };
    const samples = new Float32Array(ear.fftSize);

    // Firefox gives nothing out of a paused recording, so each stretch is also recorded by itself
    const stretches: Array<Promise<Blob>> = [];
    let endStretch = () => {};
    const startStretch = () => {
      const one = new MediaRecorder(mix.stream, { mimeType });
      const pieces: Blob[] = [];
      stretches.push(
        new Promise((done) => {
          one.ondataavailable = (e) => pieces.push(e.data);
          one.onstop = () => done(new Blob(pieces, { type: one.mimeType || mimeType }));
        }),
      );
      one.start();
      endStretch = () => {
        if (one.state !== 'inactive') one.stop();
      };
    };

    media.start();
    startStretch();
    const levels: number[] = [];
    let said = 0;
    let since: number | null = performance.now();
    /** Counts pauses and starts, so a microphone that comes late isn't used. */
    let turn = 0;
    const time = () => said + (since === null ? 0 : performance.now() - since);
    const timer = window.setInterval(() => {
      if (since === null) return;
      ear.getFloatTimeDomainData(samples);
      const level = loudness(samples);
      const slot = Math.floor(time() / SLOT_MS);
      // A window in the background is asked less often: the gap gets the same level
      while (levels.length <= slot) levels.push(level);
      levels[slot] = Math.max(levels[slot]!, level);
    }, SLOT_MS / 2);

    /** Ends the wait for the last word; says whether it paused. */
    let lastWord: ((paused: boolean) => void) | null = null;
    const pause = () => {
      lastWord?.(true);
      turn += 1;
      said = time();
      since = null;
      if (media.state === 'recording') media.pause();
      endStretch();
      letGo();
    };
    const letGoOfKey = () =>
      new Promise<boolean>((done) => {
        const slot = Math.floor(time() / SLOT_MS);
        // Not the newest: the key may be in it
        const before = levels.slice(Math.max(0, slot - 10), slot);
        const talking = since !== null && Math.max(0, ...before.slice(-2)) > TALKING;
        if (!talking) {
          pause();
          return done(true);
        }
        // What is heard now comes out of `later` in a moment, so there is time to meet the key exactly
        const key = sound.currentTime + RELEASE_MS / 1000;
        dull.frequency.setTargetAtTime(700, key - 0.02, 0.004);
        soft.gain.setTargetAtTime(0.6, key - 0.02, 0.004);
        dull.frequency.setTargetAtTime(OPEN, key + 0.12, 0.015);
        soft.gain.setTargetAtTime(1, key + 0.12, 0.015);
        // The gap is longer than the sound is late, so the word is in the recording when this says so
        const over = lastWordEnds(Math.max(...before));
        const from = performance.now();
        const id = window.setInterval(() => {
          ear.getFloatTimeDomainData(samples);
          if (over(performance.now() - from, loudness(samples))) pause();
        }, LISTEN_MS);
        lastWord = (paused) => {
          window.clearInterval(id);
          lastWord = null;
          done(paused);
        };
      });
    const resume = async () => {
      // Pressed again before the last word was over: it just goes on
      lastWord?.(false);
      // Handed over once already, and it didn't go out: there is nothing to add to any more
      if (media.state === 'inactive') throw new DOMException('The recording is finished', 'InvalidStateError');
      if (since !== null) return;
      const mine = (turn += 1);
      const again = performance.now();
      const back = await listen();
      // Paused again, sent or thrown away meanwhile
      if (mine !== turn) return back.getTracks().forEach((t) => t.stop());
      stream = back;
      plug();
      if (!warm) await firstSound(ear, () => mine !== turn);
      await pressOver(again);
      if (mine !== turn) return;
      media.resume();
      startStretch();
      since = performance.now();
    };

    let taken: Promise<Take> | undefined;
    let thrown = false;
    const stop = () => {
      taken ??= new Promise<Take>((done, failed) => {
        pause();
        window.clearInterval(timer);
        media.onerror = () => failed(new Error('The recording broke off'));
        media.onstop = () => {
          void sound.close();
          const type = media.mimeType || mimeType || 'audio/webm';
          done({
            url: thrown ? '' : URL.createObjectURL(new Blob(parts, { type })),
            mimeType: type,
            durationMs: Math.round(said),
            waveform: summarize(levels),
          });
        };
        if (media.state === 'inactive') media.onstop(new Event('stop'));
        else media.stop();
      });
      return taken;
    };
    const cancel = () => {
      thrown = true;
      stop().then(
        (t) => t.url && URL.revokeObjectURL(t.url),
        () => {},
      );
    };
    return { time, live: () => since !== null, levels, pause, letGo: letGoOfKey, resume, speaker: sound, sound: () => Promise.all(stretches), stop, cancel };
  } catch (error) {
    letGo();
    void context?.close();
    throw error;
  }
}
