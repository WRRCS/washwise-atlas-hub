/**
 * Time limits for photo sending. A frozen request must never hold an upload
 * place forever: every step is cancelled when it stops making progress, the
 * original stays on the phone, and the queue retries it later.
 */
export class UploadStalledError extends Error {
  constructor(message = "Upload stalled on a weak connection. The photo is kept on this phone and will retry.") {
    super(message);
    this.name = "UploadStalledError";
  }
}

/** Runs one step with a deadline; the step receives a signal that is aborted when the deadline passes. */
export function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, ms: number, message?: string): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(new UploadStalledError(message)); controller.abort(); }, ms);
  });
  let work: Promise<T>;
  try { work = run(controller.signal); } catch (e) { work = Promise.reject(e); }
  // The losing promise may still reject after the race is decided; that must not surface as an unhandled error.
  work.catch(() => {});
  return Promise.race([work, deadline]).finally(() => { if (timer) clearTimeout(timer); });
}

export type StallGuard = {
  /** Cancel when no bytes move for this long. Progress resets the clock, so slow-but-moving uploads continue. */
  stallMs: number;
  /** After the whole file is sent, how long to wait for the server's answer. */
  responseMs: number;
  /** Absolute ceiling for one attempt. */
  maxMs: number;
};
export const PHOTO_STALL_GUARD: StallGuard = { stallMs: 45_000, responseMs: 90_000, maxMs: 20 * 60_000 };

/**
 * A fetch-compatible sender built on XMLHttpRequest, because only it reports
 * upload progress. Used for the photo file transfer so a stall is detected by
 * "no bytes moved", not by a fixed duration that would cut off slow connections.
 */
export function stallGuardedFetch(guard: StallGuard = PHOTO_STALL_GUARD, onProgress?: () => void): typeof fetch {
  return (input, init) => new Promise<Response>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let stalled = false;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const arm = (ms: number) => { if (idle) clearTimeout(idle); idle = setTimeout(() => { stalled = true; xhr.abort(); }, ms); };
    const ceiling = setTimeout(() => { stalled = true; xhr.abort(); }, guard.maxMs);
    const finish = () => { if (idle) clearTimeout(idle); clearTimeout(ceiling); };
    try {
      xhr.open(init?.method ?? "GET", typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      new Headers(init?.headers ?? undefined).forEach((value, key) => xhr.setRequestHeader(key, value));
    } catch (e) { finish(); reject(e); return; }
    xhr.upload.onprogress = () => { arm(guard.stallMs); onProgress?.(); };
    xhr.upload.onload = () => arm(guard.responseMs);
    xhr.onprogress = () => arm(guard.responseMs);
    xhr.onload = () => {
      finish();
      const type = xhr.getResponseHeader("content-type") ?? "application/json";
      const empty = xhr.status === 204 || xhr.status === 205 || xhr.status === 304;
      try { resolve(new Response(empty ? null : xhr.responseText, { status: xhr.status, headers: { "content-type": type } })); }
      catch (e) { reject(e); }
    };
    xhr.onerror = () => { finish(); reject(new TypeError("Network request failed")); };
    xhr.onabort = () => { finish(); reject(stalled ? new UploadStalledError() : new TypeError("Upload was cancelled")); };
    arm(guard.stallMs);
    xhr.send((init?.body ?? null) as XMLHttpRequestBodyInit | null);
  });
}
