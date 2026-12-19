import { describe, expect, it } from "vitest";
import ListenQueue, {
  ListenQueueStorage,
  MAX_QUEUED_LISTENS,
} from "./listen-queue";
import { isRetryableStatus, ListenBrainzError } from "./listenbrainz-client";
import type { ListenBrainzListen } from "./schemas";

function memoryStorage(): ListenQueueStorage & { data: ListenBrainzListen[] } {
  const storage = {
    data: [] as ListenBrainzListen[],
    load: () => structuredClone(storage.data),
    save: (listens: ListenBrainzListen[]) => {
      storage.data = structuredClone(listens);
    },
  };
  return storage;
}

function listen(n: number): ListenBrainzListen {
  return {
    listened_at: n,
    track_metadata: { artist_name: "Artist", track_name: `Track ${n}` },
  };
}

describe("ListenQueue", () => {
  it("sends every queued listen in order and empties the queue", async () => {
    const queue = new ListenQueue(memoryStorage());
    queue.enqueue(listen(1));
    queue.enqueue(listen(2));

    const sent: number[] = [];
    const result = await queue.flush(async (l) => {
      sent.push(l.listened_at!);
    });

    expect(sent).toEqual([1, 2]);
    expect(result).toEqual({ sent: 2, dropped: 0, remaining: 0 });
  });

  it("stops and keeps the listens on a retryable error (offline)", async () => {
    const queue = new ListenQueue(memoryStorage());
    queue.enqueue(listen(1));
    queue.enqueue(listen(2));

    const result = await queue.flush(async () => {
      throw new ListenBrainzError("network error", true, null);
    });

    expect(result).toEqual({ sent: 0, dropped: 0, remaining: 2 });
  });

  it("removes a listen rejected by the server so it does not block the queue", async () => {
    const queue = new ListenQueue(memoryStorage());
    queue.enqueue(listen(1));
    queue.enqueue(listen(2));

    const dropped: number[] = [];
    const result = await queue.flush(
      async (l) => {
        if (l.listened_at === 1)
          throw new ListenBrainzError("HTTP 400", false, 400);
      },
      (l) => dropped.push(l.listened_at!),
    );

    expect(dropped).toEqual([1]);
    expect(result).toEqual({ sent: 1, dropped: 1, remaining: 0 });
  });

  it("keeps the queue persisted in the storage", () => {
    const storage = memoryStorage();
    new ListenQueue(storage).enqueue(listen(1));
    expect(new ListenQueue(storage).size).toBe(1);
  });

  it("removes the oldest listens when the queue is full", () => {
    const storage = memoryStorage();
    const queue = new ListenQueue(storage);
    storage.data = Array.from({ length: MAX_QUEUED_LISTENS }, (_, i) =>
      listen(i),
    );
    queue.enqueue(listen(MAX_QUEUED_LISTENS));

    expect(queue.size).toBe(MAX_QUEUED_LISTENS);
    expect(storage.data[0].listened_at).toBe(1);
  });
});

describe("isRetryableStatus", () => {
  it("retries rate limits, server errors and invalid tokens", () => {
    expect(isRetryableStatus(401)).toBe(true);
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(503)).toBe(true);
  });

  it("does not retry invalid data", () => {
    expect(isRetryableStatus(400)).toBe(false);
  });
});
