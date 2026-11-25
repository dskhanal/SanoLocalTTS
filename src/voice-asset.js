export async function fetchVoiceAsset(url, cache) {
  const cached = await cache?.match(url);
  if (cached) return cached;
  const response = await fetch(url);
  if (!response.ok) throw new Error('Voice asset download failed (HTTP ' + response.status + ').');
  // Private browsing and limited disk space may prevent persistence.
  if (cache) await cache.put(url, response.clone()).catch(() => {});
  return response;
}
