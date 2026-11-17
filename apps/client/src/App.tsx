import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { toast } from "react-toastify";
import { QRCodeSVG } from "qrcode.react";
import {
  createLink,
  ensureSession,
  listLinks,
  validateDestination,
  validateAlias,
  ApiError,
  shareShortUrl,
  watchAlias,
} from "./api";
import type { Link, AliasStatus } from "./api";
const Analytics = lazy(() => import("./components/Analytics"));
import Dialog from "./components/Dialog";
import Favicon from "./components/Favicon";
import {
  Link2,
  Copy,
  ChartColumn,
  QrCode,
  ExternalLink,
  Share2,
  Download,
  LoaderCircle,
  CircleAlert,
  CircleCheck,
} from "lucide-react";

export default function App() {
  const [links, setLinks] = useState<Link[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    // Never adopt legacy links. Only remove our own obsolete browser-storage key.
    try {
      localStorage.removeItem("shortlist.links.v1");
    } catch {
      /* Storage is not required. */
    }
    queueMicrotask(() => {
      if (!active) return;
      void ensureSession()
        .then(() => listLinks())
        .then((page) => {
          if (active) {
            setLinks(page.items);
            setCursor(page.nextCursor);
            setHistoryLoading(false);
          }
        })
        .catch((failure) => {
          if (active) {
            setHistoryError(
              failure instanceof Error
                ? failure.message
                : "Could not load links.",
            );
            setHistoryLoading(false);
          }
        });
    });
    return () => {
      active = false;
    };
  }, [historyAttempt]);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({ longUrl: "", alias: "" });
  const [aliasStatus, setAliasStatus] = useState<AliasStatus>("idle");
  const cancelAliasCheck = useRef<() => void>(() => {});
  useEffect(() => () => cancelAliasCheck.current(), []);
  const touched = useRef({ longUrl: false, alias: false });
  const urlInput = useRef<HTMLInputElement>(null);
  const aliasInput = useRef<HTMLInputElement>(null);
  const focusField = useRef<"longUrl" | "alias" | null>(null);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const [selected, setSelected] = useState<{
    link: Link;
    type: "analytics" | "qr";
  } | null>(null);
  const [observedAt, setObservedAt] = useState(Date.now);
  useEffect(() => {
    const refresh = () => setObservedAt(Date.now());
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  useEffect(() => {
    if (!pending && focusField.current) {
      (focusField.current === "longUrl"
        ? urlInput
        : aliasInput
      ).current?.focus();
      focusField.current = null;
    }
  }, [pending, fieldErrors]);
  function validateField(field: "longUrl" | "alias", value: string) {
    touched.current[field] = true;
    setFieldErrors((previous) => ({
      ...previous,
      [field]:
        field === "longUrl" ? validateDestination(value) : validateAlias(value),
    }));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || historyLoading || historyError) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const longUrl = String(values.get("longUrl") ?? "").trim();
    const customAlias = String(values.get("alias") ?? "").trim();
    setError("");
    const errors = {
      longUrl: validateDestination(longUrl),
      alias:
        validateAlias(customAlias) ||
        (aliasStatus === "taken" ? "This alias is taken. Try another." : ""),
    };
    touched.current = { longUrl: true, alias: true };
    focusField.current = errors.longUrl
      ? "longUrl"
      : errors.alias
        ? "alias"
        : null;
    setFieldErrors(errors);
    if (errors.longUrl || errors.alias) return;
    cancelAliasCheck.current();
    setAliasStatus("idle");
    submitting.current = true;
    setPending(true);
    try {
      const link = await createLink({
        longUrl,
        ...(customAlias ? { customAlias } : {}),
      });
      setLinks((previous) => [
        link,
        ...previous.filter((row) => row.shortCode !== link.shortCode),
      ]);
      form.reset();
      setAliasStatus("idle");
      touched.current = { longUrl: false, alias: false };
      setFieldErrors({ longUrl: "", alias: "" });
      toast.success("Your short link is ready.");
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "UNAUTHORIZED") {
        setLinks([]);
        setCursor(null);
        setHistoryError(
          "Your session expired. Start a new session to continue.",
        );
      }
      if (
        failure instanceof ApiError &&
        failure.code === "ALIAS_ALREADY_EXISTS"
      ) {
        setAliasStatus("taken");
        focusField.current = "alias";
        setFieldErrors((previous) => ({
          ...previous,
          alias: "This alias is taken. Try another.",
        }));
      } else
        setError(
          failure instanceof Error
            ? failure.message
            : "Could not create your link. Please try again.",
        );
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }
  async function copy(link: Link) {
    try {
      await navigator.clipboard.writeText(link.shortUrl);
      toast.success("Short link copied to clipboard.");
    } catch {
      toast.error(
        "Clipboard is unavailable. Select and copy the short URL shown in your library.",
      );
    }
  }
  async function share(link: Link) {
    const message = await shareShortUrl(link.shortUrl);
    if (message) {
      if (message.startsWith("Sharing failed.")) toast.error(message);
      else toast.success(message);
    }
  }
  return (
    <>
      <header className="flex h-16 items-center justify-between gap-3 border-b border-[#e2e7df] bg-white px-4 sm:px-6 lg:px-[max(24px,calc((100vw-1120px)/2))]">
        <a
          className="flex items-center gap-2 text-[23px] font-bold tracking-[-1px]"
          href="/"
          aria-label="Shortlist home"
        >
          <Link2 size={25} /> shortlist<span className="text-[#6d8e79]">.</span>
        </a>
        <span className="text-[11px] text-[#7c887d]">Anonymous session</span>
      </header>
      <main className="mx-auto w-full min-w-0 max-w-[1168px] px-4 py-5 sm:px-6 sm:py-[30px]">
        <div className="grid min-w-0 gap-6 sm:gap-7">
          <section className="min-w-0 rounded-[7px] border border-[#e0e5dd] bg-white p-4 sm:p-[22px]">
            <h1 className="m-0 text-xl font-semibold tracking-[-0.5px]">
              Shorten URL
            </h1>
            <form noValidate onSubmit={(event) => void submit(event)}>
              <div className="mt-[18px] grid min-w-0 grid-cols-1 items-start gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(180px,260px)_auto] [&>div]:min-w-0">
                <div className="min-w-0 first:sm:col-span-2 first:lg:col-span-1">
                  <label
                    className="mb-2 block text-xs font-medium [&_small]:ml-[5px] [&_small]:text-[10px] [&_small]:text-[#8b948b]"
                    htmlFor="longUrl"
                  >
                    Destination URL
                  </label>
                  <input
                    className="h-11 w-full min-w-0 rounded-[5px] border border-[#dce3d9] bg-[#fdfefa] px-3 py-[10px] text-base sm:text-xs text-[#263b35] aria-invalid:border-[#ba6358] aria-invalid:bg-[#fffafa] aria-invalid:focus-visible:outline-[#dba69e]"
                    ref={urlInput}
                    aria-invalid={!!fieldErrors.longUrl}
                    aria-describedby="longUrl-error"
                    onBlur={(event) =>
                      validateField("longUrl", event.currentTarget.value)
                    }
                    onChange={(event) => {
                      if (touched.current.longUrl)
                        validateField("longUrl", event.currentTarget.value);
                    }}
                    id="longUrl"
                    name="longUrl"
                    type="url"
                    placeholder="https://example.com"
                    required
                    maxLength={2048}
                    disabled={pending}
                  />
                  <p
                    className="mt-[6px] min-h-[17px] break-words text-[11px] leading-[1.5] lg:min-h-[33px] text-[#a13f35] max-[680px]:min-h-[17px]"
                    id="longUrl-error"
                    aria-live="polite"
                  >
                    {fieldErrors.longUrl}
                  </p>
                </div>
                <div>
                  <label
                    className="mb-2 block text-xs font-medium [&_small]:ml-[5px] [&_small]:text-[10px] [&_small]:text-[#8b948b]"
                    htmlFor="alias"
                  >
                    Custom Alias <small>Optional</small>
                  </label>
                  <input
                    className="h-11 w-full min-w-0 rounded-[5px] border border-[#dce3d9] bg-[#fdfefa] px-3 py-[10px] text-base sm:text-xs text-[#263b35] aria-invalid:border-[#ba6358] aria-invalid:bg-[#fffafa] aria-invalid:focus-visible:outline-[#dba69e]"
                    ref={aliasInput}
                    aria-invalid={
                      !!fieldErrors.alias || aliasStatus === "taken"
                    }
                    aria-describedby="alias-error"
                    onBlur={(event) =>
                      validateField("alias", event.currentTarget.value)
                    }
                    onChange={(event) => {
                      const alias = event.currentTarget.value.trim();
                      validateField("alias", alias);
                      cancelAliasCheck.current();
                      cancelAliasCheck.current = watchAlias(
                        alias,
                        setAliasStatus,
                      );
                    }}
                    id="alias"
                    name="alias"
                    placeholder="my-link"
                    maxLength={32}
                    disabled={pending}
                  />
                  <p
                    className="mt-[6px] min-h-[17px] break-words text-[11px] leading-[1.5] lg:min-h-[33px] text-[#a13f35] data-[status=available]:text-[#267360] data-[status=checking]:text-[#829081] data-[status=error]:text-[#829081] max-[680px]:min-h-[17px]"
                    id="alias-error"
                    data-status={fieldErrors.alias ? "invalid" : aliasStatus}
                    aria-live="polite"
                  >
                    {!fieldErrors.alias && aliasStatus === "available" && (
                      <CircleCheck
                        aria-hidden="true"
                        size={13}
                        className="mr-1 inline align-[-2px]"
                      />
                    )}
                    {aliasStatus === "taken" && (
                      <CircleAlert
                        aria-hidden="true"
                        size={13}
                        className="mr-1 inline align-[-2px]"
                      />
                    )}
                    {!fieldErrors.alias && aliasStatus === "checking" && (
                      <LoaderCircle
                        aria-hidden="true"
                        size={12}
                        className="mr-1 inline animate-spin motion-reduce:animate-none"
                      />
                    )}
                    {fieldErrors.alias ||
                      (aliasStatus === "taken"
                        ? "This alias is taken. Try another."
                        : aliasStatus === "available"
                          ? "This alias is available."
                          : aliasStatus === "checking"
                            ? "Checking availability…"
                            : aliasStatus === "error"
                              ? "Could not check availability."
                              : "")}
                  </p>
                </div>
                <button
                  className="cursor-pointer rounded-[5px] border border-[#285e4c] bg-[#285e4c] px-[13px] py-[9px] text-xs font-semibold text-white min-h-11 w-full sm:mt-[26px] lg:w-auto hover:bg-[#204e3f] disabled:cursor-default disabled:opacity-55"
                  type="submit"
                  disabled={
                    pending ||
                    historyLoading ||
                    !!historyError ||
                    aliasStatus === "taken"
                  }
                >
                  {pending ? "Creating…" : "Shorten URL"}
                </button>
              </div>
              {error && (
                <p
                  className="mt-3 rounded-[5px] bg-[#fff3f0] p-3 text-xs leading-[1.6] text-[#9c4439]"
                  role="alert"
                >
                  {error}
                </p>
              )}
            </form>
          </section>
          <section className="min-w-0" aria-labelledby="library-title">
            <div className="flex items-center justify-between">
              <h2
                className="m-0 text-xl font-semibold tracking-[-0.5px]"
                id="library-title"
              >
                Your Links
              </h2>
              <span className="text-[11px] text-[#7b8776]">
                {links.length} {links.length === 1 ? "link" : "links"}
              </span>
            </div>
            <p className="mt-2 text-[11px] text-[#8c9588]">
              Saved to your anonymous session. Losing your session cookie means
              losing access to these links.
            </p>
            {historyLoading && !links.length ? (
              <p role="status" className="py-8 text-sm text-[#829081]">
                Loading your links…
              </p>
            ) : historyError ? (
              <div
                role="alert"
                className="my-4 rounded border border-[#e0e5dd] p-4 text-sm"
              >
                <p>{historyError}</p>
                <button
                  className="mt-3 min-h-11 cursor-pointer rounded border px-3"
                  onClick={() => {
                    setHistoryError("");
                    setHistoryLoading(true);
                    setLinks([]);
                    setCursor(null);
                    setHistoryAttempt((value) => value + 1);
                  }}
                >
                  Start or retry session
                </button>
              </div>
            ) : links.length === 0 ? (
              <div className="mt-4 rounded-[7px] border border-dashed border-[#d7dfd1] px-[15px] py-10 text-center text-xs text-[#8a9584] [&_svg]:mx-auto [&_svg]:mb-[10px] [&_p]:my-2">
                <Link2 size={24} />
                <p>No links yet.</p>
              </div>
            ) : (
              <div className="mt-4 min-w-0 overflow-hidden rounded-[7px] border border-[#dfe5db]">
                {links.map((link) => {
                  const expired =
                    link.expiresAt !== null &&
                    Date.parse(link.expiresAt) <= observedAt;
                  return (
                    <article
                      className="grid min-w-0 grid-cols-[32px_minmax(0,1fr)] items-center gap-x-3 gap-y-3 border-b border-[#e8ece5] bg-white p-4 last:border-b-0 lg:flex lg:gap-4 lg:px-5 lg:py-[17px]"
                      key={link.shortCode}
                    >
                      <Favicon destination={link.longUrl} />
                      <div className="min-w-0 flex-1">
                        <a
                          className="text-sm font-semibold wrap-anywhere"
                          href={link.shortUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {link.shortUrl.replace(/^https?:\/\//, "")}
                        </a>
                        <p
                          className="mt-[5px] truncate text-[11px] text-[#899286]"
                          title={link.longUrl}
                        >
                          {link.longUrl}
                        </p>
                        {expired && (
                          <span className="mt-1 inline-block text-[10px] text-[#a16b53]">
                            Expired
                          </span>
                        )}
                      </div>
                      <div className="col-span-2 grid min-w-0 grid-cols-3 gap-1 min-[360px]:grid-cols-6 border-t border-[#edf0e9] pt-2 lg:flex lg:shrink-0 lg:gap-1 lg:border-0 lg:pt-0 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:stroke-[1.7]">
                        <a
                          className="flex min-h-11 min-w-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-2 text-[#6a7e70] hover:bg-[#eff3ed] lg:size-9 lg:min-h-9"
                          href={link.shortUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open URL"
                          aria-label="Open URL"
                        >
                          <ExternalLink />
                        </a>
                        <button
                          className="flex min-h-11 min-w-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-2 text-[#6a7e70] hover:bg-[#eff3ed] lg:size-9 lg:min-h-9"
                          title="Copy URL"
                          aria-label="Copy URL"
                          onClick={() => void copy(link)}
                        >
                          <Copy />
                        </button>
                        <button
                          className="flex min-h-11 min-w-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-2 text-[#6a7e70] hover:bg-[#eff3ed] lg:size-9 lg:min-h-9"
                          title="Analytics"
                          aria-label="Analytics"
                          onClick={() =>
                            setSelected({ link, type: "analytics" })
                          }
                        >
                          <ChartColumn />
                        </button>
                        <button
                          className="flex min-h-11 min-w-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-2 text-[#6a7e70] hover:bg-[#eff3ed] lg:size-9 lg:min-h-9"
                          title="QR Code"
                          aria-label="QR Code"
                          onClick={() => setSelected({ link, type: "qr" })}
                        >
                          <QrCode />
                        </button>
                        <button
                          className="flex min-h-11 min-w-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-2 text-[#6a7e70] hover:bg-[#eff3ed] lg:size-9 lg:min-h-9"
                          title="Share URL"
                          aria-label="Share URL"
                          onClick={() => void share(link)}
                        >
                          <Share2 />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
            {cursor && !historyError && (
              <button
                className="mt-4 min-h-11 cursor-pointer rounded border border-[#dce3de] px-4 text-sm disabled:opacity-50"
                disabled={historyLoading}
                onClick={() => {
                  setHistoryLoading(true);
                  void listLinks(cursor)
                    .then((page) => {
                      setLinks((previous) => [
                        ...new Map(
                          [...previous, ...page.items].map((link) => [
                            link.shortCode,
                            link,
                          ]),
                        ).values(),
                      ]);
                      setCursor(page.nextCursor);
                    })
                    .catch((failure) => {
                      if (
                        failure instanceof ApiError &&
                        failure.code === "UNAUTHORIZED"
                      ) {
                        setLinks([]);
                        setCursor(null);
                        setHistoryError(
                          "Your session expired. Start a new session to continue.",
                        );
                      } else
                        toast.error(
                          failure instanceof Error
                            ? failure.message
                            : "Could not load links.",
                        );
                    })
                    .finally(() => setHistoryLoading(false));
                }}
              >
                {historyLoading ? "Loading…" : "Load more"}
              </button>
            )}
          </section>
        </div>
      </main>
      {selected?.type === "analytics" && (
        <Dialog title="Analytics" close={() => setSelected(null)} wide>
          <Suspense
            fallback={
              <div
                role="status"
                className="px-[15px] py-20 text-center text-[13px] text-[#819177]"
              >
                Loading analytics…
              </div>
            }
          >
            <Analytics key={selected.link.shortCode} link={selected.link} />
          </Suspense>
        </Dialog>
      )}
      {selected?.type === "qr" && (
        <Dialog title="QR Code" close={() => setSelected(null)}>
          <p className="text-xs leading-[1.7] text-[#829081]">
            Scan to open your short link. QR opens use the same destination and
            are marked for analytics.
          </p>
          <div
            data-qr-code
            className="flex justify-center py-5 [&_svg]:h-auto [&_svg]:max-w-full"
          >
            <QRCodeSVG
              value={(() => {
                const url = new URL(selected.link.shortUrl);
                url.searchParams.set("src", "qr");
                return url.href;
              })()}
              size={240}
              marginSize={4}
              level="M"
              title={`QR code for ${selected.link.shortCode}`}
            />
          </div>
          <p className="mb-[22px] text-center text-[13px] wrap-anywhere">
            {selected.link.shortUrl}
          </p>
          <button
            className="cursor-pointer rounded-[5px] border border-[#285e4c] bg-[#285e4c] px-[13px] py-[9px] text-xs font-semibold text-white min-h-[42px] hover:bg-[#204e3f] disabled:cursor-wait disabled:opacity-55"
            onClick={() => {
              const svg = document.querySelector("[data-qr-code] svg");
              if (!svg) return;
              const url = URL.createObjectURL(
                new Blob([new XMLSerializer().serializeToString(svg)], {
                  type: "image/svg+xml",
                }),
              );
              const a = document.createElement("a");
              a.href = url;
              a.download = `${selected.link.shortCode}-qr.svg`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            <Download size={15} className="inline mr-2" />
            Download SVG
          </button>
        </Dialog>
      )}
    </>
  );
}
