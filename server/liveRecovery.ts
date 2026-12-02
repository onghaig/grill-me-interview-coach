/*
 * Decides what to do when a Gemini live connection closes, and reopens it from the last resumption handle.
 * Kept free of server state so it can be unit tested with a fake connection.
 */

export interface CloseInfo {
  model: string;
  why: string;
}

export interface RecoveryEnv<S> {
  /** The current session generation. Bumped whenever we end or replace a session on purpose. */
  getGen(): number;
  /** False once the browser has gone away. */
  clientOpen(): boolean;
  /** The latest resumption handle Gemini gave us, if any. */
  getHandle(): string | null;
  /** True when we still have what is needed to rebuild the connection config. */
  canResume(): boolean;
  /** Opens a connection from the handle. Must resolve only once the connection is established. */
  connect(handle: string, gen: number): Promise<S>;
  /** Makes the resumed connection the live one. */
  adopt(session: S): void;
  /** Closes a connection that was opened but is no longer wanted. */
  discard(session: S): Promise<void> | void;
  /** An unexpected close was accepted for handling (stop sending audio, log it). */
  onInterrupted(info: CloseInfo): void;
  onAttemptFailed(err: unknown, attempt: number): void;
  /** Resuming was not possible: end the interview. */
  onDropped(info: CloseInfo): void;
  sleep?(ms: number): Promise<void>;
  maxTries?: number;
  backoffMs?: number;
}

export type CloseOutcome = "ignored" | "resumed" | "busy" | "superseded" | "dropped";

export function createLiveRecovery<S>(env: RecoveryEnv<S>) {
  const sleep = env.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxTries = env.maxTries ?? 3;
  const backoffMs = env.backoffMs ?? 500;
  let reconnecting = false;

  type Reconnect = "resumed" | "aborted" | "busy" | "failed";

  const reconnect = async (gen: number): Promise<Reconnect> => {
    if (reconnecting) return "busy";
    if (!env.getHandle() || !env.canResume()) return "failed";
    reconnecting = true;
    try {
      for (let i = 0; i < maxTries; i++) {
        if (gen !== env.getGen() || !env.clientOpen()) return "aborted";
        try {
          const handle = env.getHandle();
          if (!handle) return "failed";
          const s = await env.connect(handle, gen);
          if (gen !== env.getGen()) {
            try { await env.discard(s); } catch {}
            return "aborted";
          }
          env.adopt(s);
          return "resumed";
        } catch (err) {
          env.onAttemptFailed(err, i + 1);
          await sleep(backoffMs * (i + 1));
        }
      }
      return "failed";
    } finally {
      reconnecting = false;
    }
  };

  return {
    /**
     * Call from a connection's onclose. `gen` is the generation the connection was opened under and
     * `established` says whether connect() ever resolved for it.
     */
    async onClose(gen: number, established: boolean, info: CloseInfo): Promise<CloseOutcome> {
      // Not ours to handle: our own cleanup or restart, or an attempt that never finished connecting
      // (the model fallback loop deals with those and must not release the lease while it tries the next model)
      if (gen !== env.getGen() || !established) return "ignored";
      env.onInterrupted(info);
      const r = await reconnect(gen);
      if (r === "resumed") return "resumed";
      if (r === "busy") return "busy";
      if (r === "aborted") return "superseded";
      if (gen !== env.getGen()) return "superseded";
      env.onDropped(info);
      return "dropped";
    },
  };
}
