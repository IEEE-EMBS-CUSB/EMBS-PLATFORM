import { describe, expect, it, vi } from "vitest";
import {
  AI_BG_MODEL_CACHE_NAME,
  createCachedFetch,
} from "@/lib/ai-background-removal";

function createMockCacheStorage() {
  const buckets = new Map<string, Map<string, Response>>();
  const storage = {
    open: vi.fn(async (name: string) => {
      if (!buckets.has(name)) {
        buckets.set(name, new Map());
      }
      const bucket = buckets.get(name)!;
      return {
        match: vi.fn(async (req: RequestInfo | URL) => {
          const key = typeof req === "string" ? req : req.toString();
          return bucket.get(key);
        }),
        put: vi.fn(async (req: RequestInfo | URL, res: Response) => {
          const key = typeof req === "string" ? req : req.toString();
          bucket.set(key, res);
        }),
        keys: vi.fn(async () =>
          Array.from(bucket.keys()).map((url) => new Request(url))
        ),
      } as unknown as Cache;
    }),
  } as unknown as CacheStorage;

  return { storage, buckets };
}

describe("ai-background-removal persistent cache", () => {
  it("caches staticimgly.com GET assets in CacheStorage and serves subsequent calls with zero network requests", async () => {
    const { storage, buckets } = createMockCacheStorage();
    const baseFetch = vi.fn(
      async () => new Response("model-bytes", { status: 200 })
    );

    const cachedFetch = createCachedFetch(
      baseFetch as unknown as typeof fetch,
      storage
    );

    const modelUrl = "https://staticimgly.com/@imgly/background-removal-data/1.7.0/model.onnx";

    const first = await cachedFetch(modelUrl);
    expect(await first.text()).toBe("model-bytes");
    expect(baseFetch).toHaveBeenCalledTimes(1);
    expect(buckets.get(AI_BG_MODEL_CACHE_NAME)?.has(modelUrl)).toBe(true);

    const second = await cachedFetch(modelUrl);
    expect(await second.text()).toBe("model-bytes");
    expect(baseFetch).toHaveBeenCalledTimes(1);
  });

  it("bypasses cache for unrelated hosts", async () => {
    const { storage } = createMockCacheStorage();
    const baseFetch = vi.fn(async () => new Response("ok", { status: 200 }));
    const cachedFetch = createCachedFetch(
      baseFetch as unknown as typeof fetch,
      storage
    );

    await cachedFetch("https://res.cloudinary.com/demo/image/upload/a.png");
    await cachedFetch("https://res.cloudinary.com/demo/image/upload/a.png");

    expect(baseFetch).toHaveBeenCalledTimes(2);
    expect(storage.open).not.toHaveBeenCalled();
  });
});
