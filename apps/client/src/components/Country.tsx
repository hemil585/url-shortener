const countries = new Intl.DisplayNames(["en"], {
  type: "region",
  fallback: "none",
});

export default function Country({ code }: { code: string }) {
  const name = /^[A-Z]{2}$/.test(code) ? countries.of(code) : undefined;
  if (!name || code === "XX" || code === "ZZ") return <span>Unknown</span>;
  const flag = String.fromCodePoint(
    ...[...code].map((letter) => 127397 + letter.charCodeAt(0)),
  );
  return (
    <span>
      <span aria-hidden="true" className="mr-2">
        {flag}
      </span>
      {name}
    </span>
  );
}
