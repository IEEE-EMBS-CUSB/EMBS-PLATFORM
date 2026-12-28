export const AI_BG_MODEL_CACHE_NAME = "embs-ai-bg-removal-v1";

const CACHEABLE_HOST_SUFFIX = "staticimgly.com";

let fetchCacheInstalled = false;
let removeBgModulePromise: Promise<typeof import("@imgly/background-removal")> | null =
  null;

function shouldCacheRequestUrl(rawUrl: string): boolean {
  try {
    const origin =
      typeof window !== "undefined" ? window.location.origin : "http://localhost";
    const parsed = new URL(rawUrl, origin);
    return parsed.hostname.toLowerCase().endsWith(CACHEABLE_HOST_SUFFIX);
  } catch {
    return false;
  }
}

export function createCachedFetch(
  baseFetch: typeof fetch,
  cacheStorage: CacheStorage | undefined,
  cacheName = AI_BG_MODEL_CACHE_NAME
): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    if (!cacheStorage || method !== "GET" || !shouldCacheRequestUrl(url)) {
      return baseFetch(input, init);
    }

    const cache = await cacheStorage.open(cacheName);
    const cached = await cache.match(url);
    if (cached) {
      return cached.clone();
    }

    const response = await baseFetch(input, init);
    if (response.ok) {
      try {
        await cache.put(url, response.clone());
      } catch {
        // Ignore quota errors so inference still succeeds.
      }
    }
    return response;
  };
}

export function installAiModelFetchCache(): void {
  if (fetchCacheInstalled || typeof window === "undefined") return;
  if (typeof globalThis.fetch !== "function" || typeof caches === "undefined") {
    return;
  }
  const originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = createCachedFetch(originalFetch, caches);
  fetchCacheInstalled = true;
}

export async function isAiBgModelCached(): Promise<boolean> {
  if (typeof window === "undefined" || typeof caches === "undefined") {
    return false;
  }
  try {
    const cache = await caches.open(AI_BG_MODEL_CACHE_NAME);
    const keys = await cache.keys();
    return keys.length > 0;
  } catch {
    return false;
  }
}

export async function removeBackgroundWithAi(
  imageBlob: Blob,
  onProgress?: (progress: { key: string; current: number; total: number }) => void
): Promise<Blob> {
  installAiModelFetchCache();

  if (!removeBgModulePromise) {
    removeBgModulePromise = import("@imgly/background-removal");
  }

  const { removeBackground } = await removeBgModulePromise;
  return removeBackground(imageBlob, {
    output: { format: "image/png" },
    progress: onProgress
      ? (key, current, total) => onProgress({ key, current, total })
      : undefined,
  });
}
