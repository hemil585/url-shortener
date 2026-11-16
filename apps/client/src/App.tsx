import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { toast } from "react-toastify";
import { QRCodeSVG } from "qrcode.react";
import {
  createLink,
  restoreLinks,
  validateDestination,
  validateAlias,
  ApiError,
  shareShortUrl,
  storageKey,
} from "./api";
import type { Link } from "./api";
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
  Trash2,
  Download,
} from "lucide-react";

export default function App() {
  const [links, setLinks] = useState(restoreLinks);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({ longUrl: "", alias: "" });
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
  function save(next: Link[]) {
    setLinks(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      return true;
    } catch {
      toast.warn(
        "Browser storage is unavailable. Your links will remain here until you leave this page.",
      );
      return false;
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const longUrl = String(values.get("longUrl") ?? "").trim();
    const customAlias = String(values.get("alias") ?? "").trim();
    setError("");
    const errors = {
      longUrl: validateDestination(longUrl),
      alias: validateAlias(customAlias),
    };
    touched.current = { longUrl: true, alias: true };
    focusField.current = errors.longUrl
      ? "longUrl"
      : errors.alias
        ? "alias"
        : null;
    setFieldErrors(errors);
    if (errors.longUrl || errors.alias) return;
    submitting.current = true;
    setPending(true);
    try {
      const link = await createLink({
        longUrl,
        ...(customAlias ? { customAlias } : {}),
      });
      const persisted = save(
        [
          link,
          ...links.filter((row) => row.shortCode !== link.shortCode),
        ].slice(0, 100),
      );
      form.reset();
      touched.current = { longUrl: false, alias: false };
      setFieldErrors({ longUrl: "", alias: "" });
      if (persisted) toast.success("Your short link is ready.");
    } catch (failure) {
      if (
        failure instanceof ApiError &&
        failure.code === "ALIAS_ALREADY_EXISTS"
      ) {
        focusField.current = "alias";
        setFieldErrors((previous) => ({
          ...previous,
          alias: "This alias is already taken. Choose another.",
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
      <header className="flex h-[66px] items-center justify-between border-b border-[#e2e7df] bg-white px-[max(24px,calc((100vw-1120px)/2))] max-[680px]:px-[18px]">
        <a className="flex items-center gap-2 text-[23px] font-bold tracking-[-1px]" href="/" aria-label="Shortlist home">
          <Link2 size={25} /> shortlist<span className="text-[#6d8e79]">.</span>
        </a>
        <span className="text-[11px] text-[#7c887d]">Guest workspace</span>
      </header>
      <main className="mx-auto max-w-[1168px] px-6 py-[30px] max-[680px]:px-[14px] max-[680px]:py-5">
        <div className="grid gap-7">
          <section className="rounded-[7px] border border-[#e0e5dd] bg-white p-[22px] max-[680px]:p-[18px]">
            <h1 className="m-0 text-xl font-semibold tracking-[-0.5px]">Shorten URL</h1>
            <form noValidate onSubmit={(event) => void submit(event)}>
              <div className="mt-[18px] grid grid-cols-[minmax(0,1fr)_minmax(150px,240px)_auto] items-start gap-4 [&>button]:mt-[26px] max-[680px]:grid-cols-1 max-[680px]:gap-[13px] max-[680px]:[&>button]:mt-0">
                <div>
                  <label className="mb-2 block text-xs font-medium [&_small]:ml-[5px] [&_small]:text-[10px] [&_small]:text-[#8b948b]" htmlFor="longUrl">Destination URL</label>
                  <input className="h-[42px] w-full min-w-0 rounded-[5px] border border-[#dce3d9] bg-[#fdfefa] px-3 py-[10px] text-xs text-[#263b35] aria-invalid:border-[#ba6358] aria-invalid:bg-[#fffafa] aria-invalid:focus-visible:outline-[#dba69e]"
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
                    className="mt-[6px] min-h-[33px] text-[11px] leading-[1.5] text-[#a13f35] max-[680px]:min-h-[17px]"
                    id="longUrl-error"
                    aria-live="polite"
                  >
                    {fieldErrors.longUrl}
                  </p>
                </div>
                <div>
                  <label className="mb-2 block text-xs font-medium [&_small]:ml-[5px] [&_small]:text-[10px] [&_small]:text-[#8b948b]" htmlFor="alias">
                    Custom Alias <small>Optional</small>
                  </label>
                  <input className="h-[42px] w-full min-w-0 rounded-[5px] border border-[#dce3d9] bg-[#fdfefa] px-3 py-[10px] text-xs text-[#263b35] aria-invalid:border-[#ba6358] aria-invalid:bg-[#fffafa] aria-invalid:focus-visible:outline-[#dba69e]"
                    ref={aliasInput}
                    aria-invalid={!!fieldErrors.alias}
                    aria-describedby="alias-error"
                    onBlur={(event) =>
                      validateField("alias", event.currentTarget.value)
                    }
                    onChange={(event) => {
                      if (touched.current.alias)
                        validateField("alias", event.currentTarget.value);
                    }}
                    id="alias"
                    name="alias"
                    placeholder="my-link"
                    maxLength={32}
                    disabled={pending}
                  />
                  <p
                    className="mt-[6px] min-h-[33px] text-[11px] leading-[1.5] text-[#a13f35] max-[680px]:min-h-[17px]"
                    id="alias-error"
                    aria-live="polite"
                  >
                    {fieldErrors.alias}
                  </p>
                </div>
                <button className="cursor-pointer rounded-[5px] border border-[#285e4c] bg-[#285e4c] px-[13px] py-[9px] text-xs font-semibold text-white min-h-[42px] hover:bg-[#204e3f] disabled:cursor-wait disabled:opacity-55" type="submit" disabled={pending}>
                  {pending ? "Creating…" : "Shorten URL"}
                </button>
              </div>
              {error && (
                <p className="mt-3 rounded-[5px] bg-[#fff3f0] p-3 text-xs leading-[1.6] text-[#9c4439]" role="alert">
                  {error}
                </p>
              )}
            </form>
          </section>
          <section className="library" aria-labelledby="library-title">
            <div className="flex items-center justify-between">
              <h2 className="m-0 text-xl font-semibold tracking-[-0.5px]" id="library-title">Your Links</h2>
              <span className="text-[11px] text-[#7b8776]">
                {links.length} {links.length === 1 ? "link" : "links"}
              </span>
            </div>
            <p className="mt-2 text-[11px] text-[#8c9588]">
              Saved in this browser. Removing a link here won’t disable it.
            </p>
            {links.length === 0 ? (
              <div className="mt-4 rounded-[7px] border border-dashed border-[#d7dfd1] px-[15px] py-10 text-center text-xs text-[#8a9584] [&_svg]:mx-auto [&_svg]:mb-[10px] [&_p]:my-2">
                <Link2 size={24} />
                <p>No links yet.</p>
              </div>
            ) : (
              <div className="mt-4 overflow-hidden rounded-[7px] border border-[#dfe5db]">
                {links.map((link) => {
                  const expired =
                    link.expiresAt !== null &&
                    Date.parse(link.expiresAt) <= observedAt;
                  return (
                    <article className="flex items-center gap-4 border-b border-[#e8ece5] bg-white px-5 py-[17px] last:border-b-0 max-[680px]:flex-wrap max-[680px]:gap-[10px] max-[680px]:p-[15px]" key={link.shortCode}>
                      <Favicon destination={link.longUrl} />
                      <div className="min-w-0 flex-1 max-[680px]:basis-[calc(100%-50px)]">
                        <a
                          className="text-sm font-semibold wrap-anywhere"
                          href={link.shortUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {link.shortUrl.replace(/^https?:\/\//, "")}
                        </a>
                        <p className="mt-[5px] truncate text-[11px] text-[#899286]" title={link.longUrl}>
                          {link.longUrl}
                        </p>
                        {expired && (
                          <span className="mt-1 inline-block text-[10px] text-[#a16b53]">Expired</span>
                        )}
                      </div>
                      <div className="flex shrink-0 gap-[3px] max-[680px]:ml-10 max-[680px]:gap-[7px] [&_svg]:size-4 [&_svg]:stroke-[1.7] [&_button]:flex [&_button]:size-[33px] [&_button]:cursor-pointer [&_button]:items-center [&_button]:justify-center [&_button]:rounded [&_button]:border-0 [&_button]:bg-transparent [&_button]:p-[7px] [&_button]:text-[#6a7e70] [&_button:hover]:bg-[#eff3ed]">
                        <a
                          className="flex size-[33px] items-center justify-center rounded p-[7px] text-[#6a7e70] hover:bg-[#eff3ed]"
                          href={link.shortUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open URL"
                          aria-label="Open URL"
                        >
                          <ExternalLink />
                        </a>
                        <button className="cursor-pointer rounded-[5px] border border-[#dce3de] bg-white px-[13px] py-[9px] text-xs font-semibold text-[#344c42] hover:bg-[#edf2ed] disabled:cursor-wait disabled:opacity-55"
                          title="Copy URL"
                          aria-label="Copy URL"
                          onClick={() => void copy(link)}
                        >
                          <Copy />
                        </button>
                        <button className="cursor-pointer rounded-[5px] border border-[#dce3de] bg-white px-[13px] py-[9px] text-xs font-semibold text-[#344c42] hover:bg-[#edf2ed] disabled:cursor-wait disabled:opacity-55"
                          title="Analytics"
                          aria-label="Analytics"
                          onClick={() =>
                            setSelected({ link, type: "analytics" })
                          }
                        >
                          <ChartColumn />
                        </button>
                        <button className="cursor-pointer rounded-[5px] border border-[#dce3de] bg-white px-[13px] py-[9px] text-xs font-semibold text-[#344c42] hover:bg-[#edf2ed] disabled:cursor-wait disabled:opacity-55"
                          title="QR Code"
                          aria-label="QR Code"
                          onClick={() => setSelected({ link, type: "qr" })}
                        >
                          <QrCode />
                        </button>
                        <button className="cursor-pointer rounded-[5px] border border-[#dce3de] bg-white px-[13px] py-[9px] text-xs font-semibold text-[#344c42] hover:bg-[#edf2ed] disabled:cursor-wait disabled:opacity-55"
                          title="Share URL"
                          aria-label="Share URL"
                          onClick={() => void share(link)}
                        >
                          <Share2 />
                        </button>
                        <button
                          className="text-[#a75f53]! hover:bg-[#fcf0ec]!"
                          title="Remove from local history"
                          aria-label={`Remove ${link.shortCode} from local history`}
                          onClick={() => {
                            if (
                              save(
                                links.filter(
                                  (row) => row.shortCode !== link.shortCode,
                                ),
                              )
                            )
                              toast.info(
                                "Removed from this browser. The short URL has not been disabled.",
                              );
                          }}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </main>
      {selected?.type === "analytics" && (
        <Dialog title="Analytics" close={() => setSelected(null)} wide>
          <Suspense fallback={<div role="status" className="px-[15px] py-20 text-center text-[13px] text-[#819177]">Loading analytics…</div>}>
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
          <div data-qr-code className="flex justify-center py-5 [&_svg]:h-auto [&_svg]:max-w-full">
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
          <p className="mb-[22px] text-center text-[13px] wrap-anywhere">{selected.link.shortUrl}</p>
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
