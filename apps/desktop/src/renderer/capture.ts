import { api, type Channel } from "./api.js";

// Hidden window: captures your mic and the call's system audio at 16 kHz and streams 100 ms
// chunks to the main process. Nothing is saved; the audio is dropped once transcribed.

let paused = false;

function describe(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === "NotAllowedError") return "permission denied";
    if (err.name === "NotFoundError") return "no device found";
    if (err.name === "NotReadableError") return "device busy or blocked";
    return `${err.name}: ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

async function sink(ctx: AudioContext, channel: Channel): Promise<AudioWorkletNode> {
  const node = new AudioWorkletNode(ctx, "pcm-chunker", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: "explicit" });
  node.port.onmessage = (e: MessageEvent<Float32Array>) => {
    if (!paused) api().audio(channel, e.data);
  };
  // A worklet only runs when connected to the output; a zero gain keeps it silent.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(ctx.destination);
  return node;
}

export async function startCapture(): Promise<void> {
  const cfg = await api().captureConfig();
  paused = cfg.paused;
  api().onCapturePaused((p) => {
    paused = p;
  });
  const ctx = new AudioContext({ sampleRate: 16000, latencyHint: "playback" });
  await ctx.audioWorklet.addModule("./pcm-worklet.js");
  if (ctx.state === "suspended") await ctx.resume();

  // Your side: the default microphone.
  try {
    const mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      video: false,
    });
    ctx.createMediaStreamSource(mic).connect(await sink(ctx, "mic"));
    mic.getAudioTracks()[0]?.addEventListener("ended", () => api().captureStatus("mic", "microphone disconnected"));
    api().captureStatus("mic", "on");
  } catch (err) {
    api().captureStatus("mic", describe(err));
  }

  // Their side: a recording (for testing), or the Mac's system audio.
  if (cfg.simulate) {
    try {
      const buf = await ctx.decodeAudioData(cfg.simulate.slice().buffer);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(await sink(ctx, "system"));
      src.connect(ctx.destination); // audible, like a real call
      src.onended = () => api().simulationEnded();
      src.start();
      api().captureStatus("system", "on");
    } catch (err) {
      api().captureStatus("system", `could not play ${cfg.simulateName ?? "the recording"}: ${describe(err)}`);
    }
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    for (const v of stream.getVideoTracks()) v.stop();
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error("no system audio track (macOS 14.2 or later is needed)");
    ctx.createMediaStreamSource(new MediaStream([track])).connect(await sink(ctx, "system"));
    track.addEventListener("ended", () => api().captureStatus("system", "system audio stopped"));
    api().captureStatus("system", "on");
  } catch (err) {
    api().captureStatus("system", describe(err));
  }
}
