import { useState } from "react";
import { Globe } from "lucide-react";
export default function Favicon({ destination }: { destination: string }) {
  const [failed, setFailed] = useState(false);
  let source: string | undefined;
  try {
    const url = new URL(destination);
    if (["http:", "https:"].includes(url.protocol))
      source = `${url.origin}/favicon.ico`;
  } catch {
    /* Invalid URLs use the generic icon. */
  }
  return (
    <span className="flex size-8 basis-8 shrink-0 items-center justify-center text-[#8c9b89] [&_img]:object-contain" aria-hidden="true">
      {source && !failed ? (
        <img
          src={source}
          width={28}
          height={28}
          loading="lazy"
          referrerPolicy="no-referrer"
          alt=""
          onError={() => setFailed(true)}
        />
      ) : (
        <Globe size={24} />
      )}
    </span>
  );
}
