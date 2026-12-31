import { readonly, writable } from "svelte/store";
import { match } from "ts-pattern";

type RequestPolicy = "latest" | "exclusive" | "parallel";

export interface RequestState {
  id: string;
  key: string;
  showLoader: boolean;
}

interface RequestOptions {
  key: string;
  policy?: RequestPolicy;
  signal?: AbortSignal;
  timeoutMs?: number;
  showLoader?: boolean;
  retryRead?: boolean;
}

interface RequestContext {
  id: string;
  signal: AbortSignal;
}

export interface Task<T> {
  id: string;
  promise: Promise<T>;
  abort: () => void;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter: string | null = null,
  ) {
    super(`HTTP ${String(status)}`);
  }
}

const retryable = (error: unknown): boolean =>
  error instanceof HttpError
    ? [429, 500, 502, 503, 504].includes(error.status)
    : error instanceof TypeError;

const retryDelay = (error: unknown, attempt: number): number => {
  if (!(error instanceof HttpError) || error.retryAfter === null) {
    return 300 * 2 ** attempt;
  }
  const seconds = Number(error.retryAfter);
  const delay = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(error.retryAfter) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : 300 * 2 ** attempt;
};

const delayWithAbort = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = (): void => {
      clearTimeout(timer);
      reject(new DOMException("Request aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });

const execute = async <T>(
  work: (context: RequestContext) => Promise<T>,
  context: RequestContext,
  retryRead: boolean,
): Promise<T> => {
  for (let attempt = 0; ; attempt += 1) {
    context.signal.throwIfAborted();
    try {
      const result = await work(context);
      context.signal.throwIfAborted();
      return result;
    } catch (error) {
      context.signal.throwIfAborted();
      if (!retryRead || attempt >= 2 || !retryable(error)) {
        throw error;
      }
      await delayWithAbort(retryDelay(error, attempt), context.signal);
    }
  }
};

export class RequestRunner {
  private readonly pending = writable<readonly RequestState[]>([]);
  private readonly keyed = new Map<string, { id: string; abort: () => void }>();
  readonly active = readonly(this.pending);

  run<T>(options: RequestOptions, work: (context: RequestContext) => Promise<T>): Task<T> {
    const policy = options.policy ?? "parallel";
    const previous = this.keyed.get(options.key);
    match(policy)
      .with("exclusive", () => {
        if (previous !== undefined) {
          throw new Error(`Request already pending: ${options.key}`);
        }
      })
      .with("latest", () => previous?.abort())
      .with("parallel", () => undefined)
      .exhaustive();

    const id = crypto.randomUUID();
    const controller = new AbortController();
    const abort = (): void => {
      controller.abort();
    };
    const signals = [controller.signal, AbortSignal.timeout(options.timeoutMs ?? 15_000)];
    if (options.signal !== undefined) {
      signals.push(options.signal);
    }
    const signal = AbortSignal.any(signals);
    if (policy !== "parallel") {
      this.keyed.set(options.key, { id, abort });
    }
    this.pending.update((items) => [
      ...items,
      { id, key: options.key, showLoader: options.showLoader ?? true },
    ]);

    const promise = execute(work, { id, signal }, options.retryRead ?? false).finally(() => {
      if (this.keyed.get(options.key)?.id === id) {
        this.keyed.delete(options.key);
      }
      this.pending.update((items) => items.filter((item) => item.id !== id));
    });
    return { id, promise, abort };
  }
}
