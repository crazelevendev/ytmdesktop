import type { ListenBrainzListen } from "./schemas";

/**
 * Where the queue is persisted. The integration uses a separate `conf` file, the tests use memory.
 */
export type ListenQueueStorage = {
  load(): ListenBrainzListen[];
  save(listens: ListenBrainzListen[]): void;
};

export type ListenQueueSendError = {
  retryable: boolean;
};

export type ListenQueueFlushResult = {
  sent: number;
  dropped: number;
  remaining: number;
};

/**
 * Keeps at most this many listens. If more are queued, the oldest ones are removed.
 */
export const MAX_QUEUED_LISTENS = 5000;

function isRetryable(error: unknown): boolean {
  if (typeof error === "object" && error !== null && "retryable" in error) {
    return (error as ListenQueueSendError).retryable === true;
  }
  // Unknown error: keep the listen to be safe
  return true;
}

/**
 * Persistent queue of listens that could not be submitted (offline, server error...)
 */
export default class ListenQueue {
  private flushing = false;

  constructor(private readonly storage: ListenQueueStorage) {}

  public get size(): number {
    return this.storage.load().length;
  }

  public enqueue(listen: ListenBrainzListen) {
    const listens = this.storage.load();
    listens.push(listen);
    if (listens.length > MAX_QUEUED_LISTENS)
      listens.splice(0, listens.length - MAX_QUEUED_LISTENS);
    this.storage.save(listens);
  }

  /**
   * Sends the queued listens in order, one by one.
   *
   * - On success the listen is removed.
   * - On a retryable error the flush stops and the listen stays in the queue.
   * - On a non retryable error (invalid data) the listen is removed so it does not block the queue.
   *
   * @param send Function which submits one listen and throws on failure
   * @param onDropped Called for each removed listen, with the error
   */
  public async flush(
    send: (listen: ListenBrainzListen) => Promise<void>,
    onDropped?: (listen: ListenBrainzListen, error: unknown) => void,
  ): Promise<ListenQueueFlushResult> {
    const result: ListenQueueFlushResult = {
      sent: 0,
      dropped: 0,
      remaining: this.size,
    };
    if (this.flushing) return result;

    this.flushing = true;
    try {
      while (this.size > 0) {
        const listen = this.storage.load()[0];
        try {
          await send(listen);
          result.sent++;
        } catch (error) {
          if (isRetryable(error)) break;
          result.dropped++;
          onDropped?.(listen, error);
        }
        // enqueue() can run during the await above. It appends, but it can also remove the oldest item when the queue is full.
        const listens = this.storage.load();
        if (
          listens.length > 0 &&
          JSON.stringify(listens[0]) === JSON.stringify(listen)
        ) {
          listens.shift();
          this.storage.save(listens);
        }
      }
    } finally {
      this.flushing = false;
    }

    result.remaining = this.size;
    return result;
  }
}
