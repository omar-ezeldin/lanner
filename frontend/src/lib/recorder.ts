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
  startedAt: number;
  stoppedAt?: number;
  /** How loud it was, 0 to 1, one for each slot so far. */
  levels: number[];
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
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
  });
  const letGo = () => stream.getTracks().forEach((t) => t.stop());
  let context: AudioContext | undefined;
  try {
    const mimeType = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4'].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    const media = new MediaRecorder(stream, { mimeType });
    const parts: Blob[] = [];
    media.ondataavailable = (e) => parts.push(e.data);

    context = new AudioContext();
    const ear = context.createAnalyser();
    ear.fftSize = 2048;
    context.createMediaStreamSource(stream).connect(ear);
    const samples = new Float32Array(ear.fftSize);

    media.start();
    const levels: number[] = [];
    const recorder: Recorder = { startedAt: performance.now(), levels, stop, cancel };
    const timer = window.setInterval(() => {
      ear.getFloatTimeDomainData(samples);
      const level = loudness(samples);
      const slot = Math.floor((performance.now() - recorder.startedAt) / SLOT_MS);
      // A window in the background is asked less often: the gap gets the same level
      while (levels.length <= slot) levels.push(level);
      levels[slot] = Math.max(levels[slot]!, level);
    }, SLOT_MS / 2);

    let taken: Promise<Take> | undefined;
    let thrown = false;
    function stop() {
      taken ??= new Promise<Take>((done, failed) => {
        recorder.stoppedAt = performance.now();
        window.clearInterval(timer);
        media.onerror = () => failed(new Error('The recording broke off'));
        media.onstop = () => {
          letGo();
          void context?.close();
          const type = media.mimeType || mimeType || 'audio/webm';
          done({
            url: thrown ? '' : URL.createObjectURL(new Blob(parts, { type })),
            mimeType: type,
            durationMs: Math.round(recorder.stoppedAt! - recorder.startedAt),
            waveform: summarize(levels),
          });
        };
        if (media.state === 'inactive') media.onstop(new Event('stop'));
        else media.stop();
      });
      return taken;
    }
    function cancel() {
      thrown = true;
      stop().then(
        (t) => t.url && URL.revokeObjectURL(t.url),
        () => {},
      );
    }
    return recorder;
  } catch (error) {
    letGo();
    void context?.close();
    throw error;
  }
}
