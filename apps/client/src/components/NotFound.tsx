import { ArrowLeft, Link2, MessageSquareText, SearchX } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-dvh bg-[#f7f8f6] text-[#263b35]">
      <header className="flex h-16 items-center justify-center border-b border-[#e2e7df] bg-white px-4 sm:h-20">
        <a
          href="/"
          aria-label="Shortlist home"
          className="flex items-center gap-2 text-[23px] font-bold tracking-[-1px]"
        >
          <Link2 size={25} aria-hidden="true" /> shortlist
          <span className="text-[#6d8e79]">.</span>
        </a>
      </header>
      <main className="mx-auto w-full max-w-3xl px-5 pb-12 pt-14 text-center sm:px-8 sm:pt-24">
        <span className="inline-block rounded-full border border-[#dce5dc] bg-white px-3 py-1 text-xs font-medium tracking-wider text-[#738778]">
          404
        </span>
        <h1 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl">
          Link not found
        </h1>
        <p className="mx-auto mt-4 max-w-md text-sm leading-6 text-[#7c887d]">
          This link doesn’t exist. Double-check the address or ask the sender
          for the correct link.
        </p>
        <a
          href="/"
          className="mt-7 inline-flex min-h-11 items-center justify-center gap-2 rounded-[5px] bg-[#285e4c] px-5 py-3 text-sm font-medium text-white hover:bg-[#204e3f]"
        >
          <ArrowLeft size={16} aria-hidden="true" /> Go to homepage
        </a>
        <div className="mt-12 grid grid-cols-1 gap-5 border-t border-[#e2e7df] pt-8 text-left sm:mt-16 sm:grid-cols-2 sm:gap-8 sm:pt-10">
          <section className="flex items-start gap-4">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-[#e0e5dd] bg-white text-[#678673]">
              <SearchX size={22} strokeWidth={1.6} aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-sm font-semibold">Check the URL</h2>
              <p className="mt-2 text-sm leading-6 text-[#7c887d]">
                Check for typos or missing characters. Short links are
                case-sensitive.
              </p>
            </div>
          </section>
          <section className="flex items-start gap-4">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-[#e0e5dd] bg-white text-[#678673]">
              <MessageSquareText
                size={22}
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </span>
            <div>
              <h2 className="text-sm font-semibold">
                Ask for the correct link
              </h2>
              <p className="mt-2 text-sm leading-6 text-[#7c887d]">
                Ask the person who shared this link to resend the correct
                address.
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
