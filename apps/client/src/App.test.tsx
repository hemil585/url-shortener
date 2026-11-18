import Country from './components/Country';
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import App from "./App";
import Analytics from "./components/Analytics";
import Dialog from "./components/Dialog";
import Favicon from "./components/Favicon";
import NotFound from "./components/NotFound";
import {
  ensureSession,
  listLinks,
  shareShortUrl,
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
  it('renders real country codes as names and flags and handles unknown geography', () => {
    expect(renderToStaticMarkup(<Country code="IN" />)).toContain('India');
    expect(renderToStaticMarkup(<Country code="JP" />)).toContain('🇯🇵');
    expect(renderToStaticMarkup(<Country code="Unknown" />)).toBe('<span>Unknown</span>');
    expect(renderToStaticMarkup(<Country code="ZZ" />)).toBe('<span>Unknown</span>');
  });
  it('loads server-owned history without rendering old browser-owned entries', () => {
    vi.stubGlobal('localStorage', { getItem: vi.fn(() => JSON.stringify([link])) });
    const html = renderToStaticMarkup(<App/>);expect(html).toContain('Loading your links');expect(html).not.toContain(link.shortCode);
    expect(localStorage.getItem).not.toHaveBeenCalled();expect(html).not.toContain('Remove from local history');
  });
  it("renders a consistent fallback for unsupported favicon origins", () => {
    const html = renderToStaticMarkup(
      <Favicon destination="javascript:alert(1)" />,
    );
    expect(html).not.toContain("<img");
    expect(html).toContain("<svg");
    expect(html).toContain('aria-hidden="true"');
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

describe("analytics first open", () => {
  it("renders loading content inside a single parent dialog", () => {
    const html = renderToStaticMarkup(
      <Dialog title="Analytics" close={() => {}} wide>
        <Analytics link={link} />
      </Dialog>,
    );
    expect(html.match(/<dialog\b/g)).toHaveLength(1);
    expect(html).toContain("Loading analytics");
    expect(html.match(/id="dialog-title"/g)).toHaveLength(1);
  });
});

describe("alias availability debounce", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it("waits 450ms and never queries empty or invalid aliases", async () => {
    vi.useFakeTimers();
    const query = vi.fn(async (alias: string) => ({ alias, available: true }));
    const update = vi.fn();
    watchAlias("", update, query)();
    watchAlias("ADMIN", update, query)();
    const cancel = watchAlias("MyAlias", update, query);
    expect(update).toHaveBeenLastCalledWith("checking");
    await vi.advanceTimersByTimeAsync(449);
    expect(query).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(query).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenLastCalledWith("available");
    cancel();
  });
  it("cancels debounce and in-flight requests and ignores stale responses", async () => {
    vi.useFakeTimers();
    let resolve!: (value: { alias: string; available: boolean }) => void;
    const query = vi.fn<
      (
        alias: string,
        signal: AbortSignal,
      ) => Promise<{ alias: string; available: boolean }>
    >(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const update = vi.fn();
    const cancelEarly = watchAlias("FirstAlias", update, query);
    cancelEarly();
    await vi.advanceTimersByTimeAsync(500);
    expect(query).not.toHaveBeenCalled();
    const cancel = watchAlias("SecondAlias", update, query);
    await vi.advanceTimersByTimeAsync(450);
    const signal = query.mock.calls[0]?.[1];
    cancel();
    expect(signal?.aborted).toBe(true);
    resolve({ alias: "SecondAlias", available: false });
    await Promise.resolve();
    expect(update).not.toHaveBeenCalledWith("taken");
  });
  it("reports taken names and neutral request failures", async () => {
    vi.useFakeTimers();
    const update = vi.fn();
    const taken = watchAlias("TakenAlias", update, async (alias) => ({
      alias,
      available: false,
    }));
    await vi.advanceTimersByTimeAsync(450);
    expect(update).toHaveBeenLastCalledWith("taken");
    taken();
    const failed = watchAlias("OtherAlias", update, async () => {
      throw new Error("Offline");
    });
    await vi.advanceTimersByTimeAsync(450);
    expect(update).toHaveBeenLastCalledWith("error");
    failed();
  });
  it("creates generated links without an availability request", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(JSON.stringify(link), { status: 201 }),
    );
    vi.stubGlobal("fetch", fetch);
    await createLink({ longUrl: link.longUrl });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toMatch(/\/api\/v1\/urls$/);
    expect(fetch.mock.calls[0]?.[1]?.method).toBe("POST");
  });
});

describe("not found page", () => {
  it("shows only the requested two help sections and a homepage link", () => {
    const html = renderToStaticMarkup(<NotFound />);
    expect(html).toContain("404");
    expect(html).toContain("Link not found");
    expect(html).toContain("Check the URL");
    expect(html).toContain("Ask for the correct link");
    expect(html).toContain("case-sensitive");
    expect(html).toContain('href="/"');
    expect(html.match(/<section\b/g)).toHaveLength(2);
    expect(html).not.toContain("Contact Support");
  });
});

describe("public client link origin", () => {
  it("preserves the configured public short-link origin returned by the API", async () => {
    vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ...link,
              shortUrl: "http://localhost:8080/" + link.shortCode,
            }),
            { status: 201 },
          ),
      ),
    );
    expect((await createLink({ longUrl: link.longUrl })).shortUrl).toBe(
      "http://localhost:8080/" + link.shortCode,
    );
  });
});

describe('anonymous session API', () => {
  it('checks and creates a session once with cookie-based requests and then reads server history', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(JSON.stringify({ sessionActive: false }))).mockResolvedValueOnce(new Response(JSON.stringify({ sessionActive: true }))).mockResolvedValueOnce(new Response(JSON.stringify({ items: [link], nextCursor: null })));
    vi.stubGlobal('fetch', fetch);const first = ensureSession();expect(ensureSession()).toBe(first);await first;
    expect((await listLinks()).items).toHaveLength(1);expect(fetch.mock.calls.map(call => call[0])).toEqual(['/api/v1/session','/api/v1/session','/api/v1/urls?limit=20']);
    expect(fetch.mock.calls.every(call => call[1]?.credentials === 'same-origin')).toBe(true);expect(fetch.mock.calls[1]?.[1]?.body).toBe('{}');
  });
  it('reuses active sessions and reports expiry without claiming legacy links', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(JSON.stringify({ sessionActive: true }))).mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Session expired' } }), { status: 401 }));vi.stubGlobal('fetch', fetch);
    await ensureSession();expect(fetch).toHaveBeenCalledTimes(1);await expect(listLinks()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});
