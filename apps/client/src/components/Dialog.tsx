import { X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
export default function Dialog({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close(): void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      dialog?.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain border border-[#dde4d8] p-0 text-[#263b35] bg-[#fcfdf9] shadow-[0_20px_90px_#15312322] backdrop:bg-[#1c302a88] ml-auto mr-0 my-0 h-dvh max-h-dvh w-full max-w-[960px] rounded-none sm:rounded-l-xl" : "border border-[#dde4d8] p-0 text-[#263b35] bg-[#fcfdf9] shadow-[0_20px_90px_#15312322] backdrop:bg-[#1c302a88] m-auto max-h-[92dvh] w-[calc(100%_-_24px)] max-w-[480px] rounded-xl"}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      aria-labelledby="dialog-title"
    >
      <div className={wide ? "min-w-0 p-4 sm:p-[34px]" : "min-w-0 p-4 sm:p-[30px]"}>
        <header className="mb-[18px] flex min-w-0 items-center justify-between gap-[15px] [&_h2]:mt-2 [&_h2]:text-2xl [&_h2]:font-medium [&_h2]:tracking-[-0.7px] max-[680px]:[&_h2]:text-[21px]">
          <div>
            <h2 id="dialog-title">{title}</h2>
          </div>
          <button
            className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[5px] border-0 bg-transparent p-[9px] text-lg hover:bg-[#edf2ed]"
            aria-label="Close dialog"
            onClick={close}
          >
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
