import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchHosted } from "../../src/lib/hosted";

const HOST = "https://host.example";
describe("fetchHosted", () => {
  let host: (signal: AbortSignal) => Promise<Response>;
  const asked: string[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("VITE_CLOUDFLARE_HOST", HOST);
    asked.length = 0;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      asked.push(url);
      return url.startsWith(HOST) ? host(init!.signal!) : Promise.resolve(new Response("own"));
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("uses the other host when it answers, and lets a slow download run", async () => {
    let signal!: AbortSignal;
    host = async s => { signal = s; return new Response("host"); };
    const res = await fetchHosted("/a.gz");
    await vi.advanceTimersByTimeAsync(60000);
    expect(signal.aborted).toBe(false);
    expect(await res.text()).toBe("host");
  });
  it("falls back when the host fails, or doesn't have the file", async () => {
    host = () => Promise.reject(new TypeError("down"));
    expect(await (await fetchHosted("/a.gz")).text()).toBe("own");
    host = async () => new Response("", { status: 404 });
    expect(await (await fetchHosted("/a.gz")).text()).toBe("own");
  });
  it("falls back when the host never answers", async () => {
    host = signal => new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason)));
    const got = fetchHosted("/a.gz");
    await vi.advanceTimersByTimeAsync(5000);
    expect(await (await got).text()).toBe("own");
  });
  it("asks only this site when there is no other host", async () => {
    vi.stubEnv("VITE_CLOUDFLARE_HOST", "");
    await fetchHosted("/a.gz");
    expect(asked).toEqual(["/a.gz"]);
  });
});
