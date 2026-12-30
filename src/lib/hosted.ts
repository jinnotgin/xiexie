/** How long the other host gets to start answering. Not a limit on the download, which can be slow on a phone. */
const WAIT_MS = 5000;

/** Fetches one of the app's big files from Cloudflare, where bandwidth is free, when this is the old address; from here if that fails or hangs. src/sw.js does the same. */
export async function fetchHosted(url: string): Promise<Response> {
  const host = import.meta.env.VITE_CLOUDFLARE_HOST;
  if (host) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), WAIT_MS);
    try {
      const res = await fetch(host + url, { signal: stop.signal });
      if (res.ok) return res;
    } catch { /* unreachable or stuck: use this site's own copy */ }
    finally { clearTimeout(timer); }
  }
  return fetch(url);
}
