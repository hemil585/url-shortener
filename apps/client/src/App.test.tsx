import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import App from "./App";
import Analytics from "./components/Analytics";
import Dialog from "./components/Dialog";
import Favicon from "./components/Favicon";
import {
  restoreLinks,
  shareShortUrl,
  storageKey,
  validateDestination,
  validateAlias,
  createLink,
  ApiError,
  watchAlias,
} from "./api";
const link = {
  id: "1",
  shortCode: "Ab123Z",
  shortUrl: "https://short.example/Ab123Z",
  longUrl: "https://github.com/repo/path",
  createdAt: "2026-01-01T00:00:00Z",
  expiresAt: "2099-01-01T00:00:00Z",
  isCustomAlias: false,
};
afterEach(() => {
  vi.unstubAllGlobals();
});
describe("compact link interface", () => {
  it("shows accessible actions, origin favicon, and no active expiration duration or controls", () => {
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify([link]) });
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain("Shorten URL");
    expect(html).toContain("Your Links");
    for (const action of [
      "Copy URL",
      "Share URL",
      "Open URL",
      "Analytics",
      "QR Code",
      "Remove Ab123Z from local history",
    ])
      expect(html).toContain(`aria-label="${action}"`);
    expect(html).toContain("https://github.com/favicon.ico");
    expect(html).toContain('loading="lazy"');
    expect(html).not.toMatch(
      /Expires|Valid for|No expiration|datetime-local|SMALL LINKS|connection count/,
    );
  });
  it("shows only Expired for expired links and preserves stored dates", () => {
    const expired = { ...link, expiresAt: "2000-01-01T00:00:00Z" };
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify([expired]) });
    expect(renderToStaticMarkup(<App />)).toContain(">Expired<");
    expect(restoreLinks()[0]?.expiresAt).toBe(expired.expiresAt);
  });
  it("renders a consistent fallback for unsupported favicon origins", () => {
    const html = renderToStaticMarkup(
      <Favicon destination="javascript:alert(1)" />,
    );
    expect(html).not.toContain("<img");
    expect(html).toContain("<svg");
    expect(html).toContain('aria-hidden="true"');
  });
  it("restores the locally updated history without inventing server deletion", () => {
    const stored = new Map([[storageKey, JSON.stringify([link])]]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    expect(restoreLinks()).toHaveLength(1);
    localStorage.setItem(storageKey, "[]");
    expect(restoreLinks()).toEqual([]);
  });
  it("shares the short URL, falls back to clipboard, and ignores cancellation", async () => {
    const share = vi.fn(async () => {});
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    expect(await shareShortUrl(link.shortUrl)).toBe("Link shared.");
    expect(share).toHaveBeenCalledWith({
      title: "Short link",
      url: link.shortUrl,
    });
    expect(writeText).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await shareShortUrl(link.shortUrl)).toContain("copied");
    expect(writeText).toHaveBeenCalledWith(link.shortUrl);
    vi.stubGlobal("navigator", {
      share: vi.fn(async () => {
        throw new DOMException("Cancelled", "AbortError");
      }),
    });
    expect(await shareShortUrl(link.shortUrl)).toBeNull();
    vi.stubGlobal("navigator", {
      clipboard: {
        writeText: vi.fn(async () => {
          throw new Error("Denied");
        }),
      },
    });
    expect(await shareShortUrl(link.shortUrl)).toContain("failed");
  });
});

describe("creation field validation", () => {
  it("requires complete HTTP(S) URLs and rejects malformed or credential-bearing destinations", () => {
    for (const url of [
      "",
      "example.com",
      "https:///example.com",
      "javascript:alert(1)",
      "https://user:pass@example.com",
      "https://example.com/a b",
    ])
      expect(validateDestination(url)).not.toBe("");
    expect(validateDestination("https://example.com/a?q=b")).toBe("");
    expect(
      validateDestination("https://example.com/" + "a".repeat(2048)),
    ).toContain("2,048");
  });
  it("allows optional aliases, enforces boundaries, and recognizes reserved names", () => {
    for (const alias of ["", "My-Link_123", "Ab12"])
      expect(validateAlias(alias)).toBe("");
    for (const alias of [
      "abc",
      "-alias",
      "alias_",
      "a".repeat(33),
      "has space",
    ])
      expect(validateAlias(alias)).not.toBe("");
    expect(validateAlias("ADMIN")).toContain("reserved");
  });
  it("preserves the server alias conflict code for field-specific feedback", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                code: "ALIAS_ALREADY_EXISTS",
                message: "Alias is taken",
              },
            }),
            { status: 409 },
          ),
      ),
    );
    await expect(
      createLink({ longUrl: "https://example.com", customAlias: "taken" }),
    ).rejects.toBeInstanceOf(ApiError);
    await expect(
      createLink({ longUrl: "https://example.com", customAlias: "taken" }),
    ).rejects.toMatchObject({ code: "ALIAS_ALREADY_EXISTS" });
  });
});

describe('analytics first open', () => {
  it('renders loading content inside a single parent dialog', () => {
    const html = renderToStaticMarkup(<Dialog title="Analytics" close={() => {}} wide><Analytics link={link}/></Dialog>);
    expect(html.match(/<dialog\b/g)).toHaveLength(1);
    expect(html).toContain('Loading analytics');
    expect(html.match(/id="dialog-title"/g)).toHaveLength(1);
  });
});

describe('alias availability debounce', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('waits 450ms and never queries empty or invalid aliases', async () => {
    vi.useFakeTimers();const query = vi.fn(async (alias: string) => ({ alias, available: true }));const update = vi.fn();
    watchAlias('', update, query)();watchAlias('ADMIN', update, query)();
    const cancel = watchAlias('MyAlias', update, query);expect(update).toHaveBeenLastCalledWith('checking');
    await vi.advanceTimersByTimeAsync(449);expect(query).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);expect(query).toHaveBeenCalledTimes(1);expect(update).toHaveBeenLastCalledWith('available');cancel();
  });
  it('cancels debounce and in-flight requests and ignores stale responses', async () => {
    vi.useFakeTimers();let resolve!: (value: { alias: string; available: boolean }) => void;
    const query = vi.fn<(alias: string, signal: AbortSignal) => Promise<{ alias: string; available: boolean }>>(() => new Promise(done => { resolve = done; }));const update = vi.fn();
    const cancelEarly = watchAlias('FirstAlias', update, query);cancelEarly();await vi.advanceTimersByTimeAsync(500);expect(query).not.toHaveBeenCalled();
    const cancel = watchAlias('SecondAlias', update, query);await vi.advanceTimersByTimeAsync(450);const signal = query.mock.calls[0]?.[1];cancel();expect(signal?.aborted).toBe(true);
    resolve({ alias: 'SecondAlias', available: false });await Promise.resolve();expect(update).not.toHaveBeenCalledWith('taken');
  });
  it('reports taken names and neutral request failures', async () => {
    vi.useFakeTimers();const update = vi.fn();const taken = watchAlias('TakenAlias', update, async alias => ({ alias, available: false }));await vi.advanceTimersByTimeAsync(450);expect(update).toHaveBeenLastCalledWith('taken');taken();
    const failed = watchAlias('OtherAlias', update, async () => { throw new Error('Offline'); });await vi.advanceTimersByTimeAsync(450);expect(update).toHaveBeenLastCalledWith('error');failed();
  });
  it('creates generated links without an availability request', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(JSON.stringify(link), { status: 201 }));vi.stubGlobal('fetch', fetch);
    await createLink({ longUrl: link.longUrl });expect(fetch).toHaveBeenCalledTimes(1);expect(fetch.mock.calls[0]?.[0]).toMatch(/\/api\/v1\/urls$/);expect(fetch.mock.calls[0]?.[1]?.method).toBe('POST');
  });
});
