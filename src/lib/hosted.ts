/** Fetches one of the app's big files from Cloudflare, where bandwidth is free, when this is the old address; from here if that fails. src/sw.js does the same. */
export async function fetchHosted(url: string): Promise<Response> {
  const host = import.meta.env.VITE_CLOUDFLARE_HOST;
  if (host) {
    try {
      const res = await fetch(host + url);
      if (res.ok) return res;
    } catch { /* unreachable: use this site's own copy */ }
  }
  return fetch(url);
}
