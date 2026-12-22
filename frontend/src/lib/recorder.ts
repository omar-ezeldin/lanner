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
  /** Rejects when the microphone doesn't come back. The recording stays. */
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

/** Asks for the microphone the first time. The sound stays on this computer until it is sent. */
export async function startRecording(): Promise<Recorder> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new DOMException('No microphone here', 'NotSupportedError');
  }
  const listen = () =>
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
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
    const ear = sound.createAnalyser();
    ear.fftSize = 2048;
    const plug = () => {
      voice = sound.createMediaStreamSource(stream!);
      voice.connect(ear);
      voice.connect(mix);
    };
    plug();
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

    const pause = () => {
      turn += 1;
      said = time();
      since = null;
      if (media.state === 'recording') media.pause();
      endStretch();
      letGo();
    };
    const resume = async () => {
      if (since !== null || media.state === 'inactive') return;
      const mine = (turn += 1);
      const back = await listen();
      // Paused again, sent or thrown away meanwhile
      if (mine !== turn) return back.getTracks().forEach((t) => t.stop());
      stream = back;
      plug();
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
    return { time, live: () => since !== null, levels, pause, resume, speaker: sound, sound: () => Promise.all(stretches), stop, cancel };
  } catch (error) {
    letGo();
    void context?.close();
    throw error;
  }
}
