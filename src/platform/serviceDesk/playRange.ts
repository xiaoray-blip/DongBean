export type Player = HTMLVideoElement & {captureStream?: () => MediaStream};
type Options = {
  video: Player;
  start: number;
  end: number;
  record: boolean;
  signal: AbortSignal;
  complete: (clip?: Blob) => void;
  failed: () => void;
};

// Only the local media element supplies tracks. Cancellation also detaches
// the final onstop event, so an interrupted take never becomes a saved clip.
export async function playRange({video, start, end, record, signal, complete, failed}: Options) {
  if (signal.aborted) return;
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let timer = 0;
  let stopped = false;
  const parts: Blob[] = [];

  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    video.pause();
    if (recorder && recorder.state !== "inactive") recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
  }
  function abort() {
    if (recorder) {
      recorder.onstop = null;
      recorder.onerror = null;
      recorder.ondataavailable = null;
    }
    stop();
    signal.removeEventListener("abort", abort);
  }
  function fail() {
    abort();
    if (!signal.aborted) failed();
  }
  function finish(clip?: Blob) {
    abort();
    if (!signal.aborted) complete(clip);
  }
  signal.addEventListener("abort", abort, {once: true});
  try {
    video.pause();
    video.currentTime = start;
    video.playbackRate = 1;
    if (record) {
      stream = video.captureStream!();
      const mimeType = stream.getVideoTracks().length ? "video/webm" : "audio/webm";
      recorder = new MediaRecorder(stream, {mimeType});
      recorder.ondataavailable = event => {
        if (event.data.size) parts.push(event.data);
      };
      recorder.onerror = fail;
      recorder.onstop = () => {
        if (!parts.length) return fail();
        finish(new Blob(parts, {type: mimeType}));
      };
      recorder.start(500);
    }
    await video.play();
    if (stopped) return;
    timer = window.setInterval(() => {
      if (video.ended || video.currentTime >= end) {
        stop();
        if (!record) finish();
      } else if (video.paused) fail();
    }, 25);
  } catch {
    if (!stopped) fail();
  }
}
