import Country from "./Country";
import { FileSpreadsheet, FileJson } from "lucide-react";
import { useEffect, useState } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { metric, exportData, relative } from "../api";
import type { Link, Range, Overview, Series, Breakdown } from "../api";
const groups = [
  "countries",
  "referrers",
  "devices",
  "sources",
  "browsers",
  "operating-systems",
] as const;
const tones = {
  blue: "[&::-webkit-progress-value]:bg-blue-500 [&::-moz-progress-bar]:bg-blue-500",
  violet:
    "[&::-webkit-progress-value]:bg-violet-500 [&::-moz-progress-bar]:bg-violet-500",
  amber:
    "[&::-webkit-progress-value]:bg-amber-500 [&::-moz-progress-bar]:bg-amber-500",
  cyan: "[&::-webkit-progress-value]:bg-cyan-500 [&::-moz-progress-bar]:bg-cyan-500",
  rose: "[&::-webkit-progress-value]:bg-rose-500 [&::-moz-progress-bar]:bg-rose-500",
  indigo:
    "[&::-webkit-progress-value]:bg-indigo-500 [&::-moz-progress-bar]:bg-indigo-500",
  slate:
    "[&::-webkit-progress-value]:bg-slate-400 [&::-moz-progress-bar]:bg-slate-400",
};
const groupTone = [
  tones.blue,
  tones.violet,
  tones.amber,
  tones.rose,
  tones.cyan,
  tones.indigo,
];
const categoryTone: Record<string, string> = {
  desktop: tones.amber,
  mobile: tones.blue,
  tablet: tones.violet,
  unknown: tones.slate,
  link: tones.blue,
  qr: tones.rose,
};
type Data = {
  range: Range;
  overview: Overview;
  series: Series;
  groups: Breakdown[];
};
export default function Analytics({ link }: { link: Link }) {
  const [range, setRange] = useState<Range>("30d");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    data?: Data;
    error?: string;
    loading: boolean;
  }>({ loading: true });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = setTimeout(() => controller.abort(), 30000);
    async function load() {
      try {
        // Sequential reads respect the server's one-query API capacity and leave ingestion room.
        const overview = await metric<Overview>(
          link.shortCode,
          "overview",
          range,
          controller.signal,
        );
        const series = await metric<Series>(
          link.shortCode,
          "timeseries",
          range,
          controller.signal,
        );
        const breakdowns: Breakdown[] = [];
        for (const group of groups)
          breakdowns.push(
            await metric<Breakdown>(
              link.shortCode,
              group,
              range,
              controller.signal,
            ),
          );
        if (active)
          setState({
            data: { range, overview, series, groups: breakdowns },
            loading: false,
          });
      } catch (error) {
        if (active)
          setState((previous) => ({
            ...previous,
            loading: false,
            error: controller.signal.aborted
              ? "Analytics took too long. Please retry."
              : error instanceof Error
                ? error.message
                : "Could not load analytics.",
          }));
      } finally {
        clearTimeout(timeout);
      }
    }
    // Strict Mode immediately cleans up its first effect setup. Defer network work
    // so that abandoned setup never competes for the API's single query slot.
    queueMicrotask(() => {
      if (active) void load();
    });
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [link.shortCode, range, attempt]);
  const data = state.data;
  async function download(format: "csv" | "json") {
    setExporting(true);
    setExportError("");
    try {
      await exportData(link.shortCode, range, format);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Export failed.");
    } finally {
      setExporting(false);
    }
  }
  return (
    <>
      <p className="mb-[25px] text-[13px] text-[#82917d] wrap-anywhere">
        {link.shortUrl}
      </p>
      <div className="mb-5 flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between [&_button]:min-h-11">
        <div
          className="grid w-full min-w-0 grid-cols-5 gap-[3px] rounded-md bg-[#eef2e9] p-[3px] sm:flex sm:w-auto [&_button]:min-w-0 [&_button]:whitespace-nowrap [&_button]:border-transparent [&_button]:bg-transparent [&_button]:px-1 sm:[&_button]:px-[13px] [&_button]:py-[7px] [&_button[aria-pressed=true]]:bg-[#285e4c] [&_button[aria-pressed=true]]:text-white"
          aria-label="Analytics date range"
        >
          {(["24h", "7d", "30d", "90d", "all"] as Range[]).map((value) => (
            <button
              className="cursor-pointer rounded-[5px] border border-[#dce3de] bg-white px-[13px] py-[9px] text-[13px] font-semibold text-[#344c42] hover:bg-[#edf2ed] disabled:cursor-wait disabled:opacity-55"
              key={value}
              disabled={state.loading}
              aria-pressed={range === value}
              onClick={() => {
                if (range !== value) {
                  setState((previous) => ({
                    ...(previous.data ? { data: previous.data } : {}),
                    loading: true,
                  }));
                  setExportError("");
                  setRange(value);
                }
              }}
            >
              {value === "all" ? "All time" : value}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <button
            className="cursor-pointer rounded-[5px] border border-[#dce3de] bg-white px-[13px] py-[9px] text-[13px] font-semibold text-[#344c42] hover:bg-[#edf2ed] disabled:cursor-wait disabled:opacity-55"
            disabled={exporting || state.loading || !!state.error}
            onClick={() => void download("csv")}
          >
            <FileSpreadsheet
              size={16}
              aria-hidden="true"
              className="mr-2 inline"
            />
            CSV
          </button>
          <button
            className="cursor-pointer rounded-[5px] border border-[#dce3de] bg-white px-[13px] py-[9px] text-[13px] font-semibold text-[#344c42] hover:bg-[#edf2ed] disabled:cursor-wait disabled:opacity-55"
            disabled={exporting || state.loading || !!state.error}
            onClick={() => void download("json")}
          >
            <FileJson size={16} aria-hidden="true" className="mr-2 inline" />
            JSON
          </button>
        </div>
      </div>
      {exportError && (
        <p
          role="alert"
          className="mt-3 rounded-[5px] bg-[#fff3f0] p-3 text-[13px] leading-[1.6] text-[#9c4439]"
        >
          {exportError}
        </p>
      )}
      {data && (
        <div
          className="mb-2 flex min-w-0 flex-wrap break-words min-h-8 items-center gap-[10px] text-[13px] text-[#7b877b] [&_button]:px-2 [&_button]:py-1"
          role={state.error ? "alert" : "status"}
          aria-live="polite"
        >
          {state.loading ? (
            `Updating… Showing the previous ${data.range === "all" ? "all-time" : data.range} results.`
          ) : state.error ? (
            <>
              <span>{state.error} Previous results are still shown.</span>
              <button
                className="cursor-pointer rounded-[5px] border border-[#dce3de] bg-white px-[13px] py-[9px] text-[13px] font-semibold text-[#344c42] hover:bg-[#edf2ed] disabled:cursor-wait disabled:opacity-55"
                onClick={() => {
                  setState((previous) => ({
                    ...(previous.data ? { data: previous.data } : {}),
                    loading: true,
                  }));
                  setAttempt((value) => value + 1);
                }}
              >
                Retry
              </button>
            </>
          ) : null}
        </div>
      )}
      {!data &&
        (state.loading ? (
          <div
            role="status"
            className="px-[15px] py-20 text-center text-sm text-[#819177]"
          >
            <span className="mr-2 inline-block size-3 rounded-full bg-[#90a484]" />{" "}
            Loading analytics…
          </div>
        ) : state.error ? (
          <div
            role="alert"
            className="px-[15px] py-10 text-center text-[13px] text-[#8a9584] [&_h3]:text-base [&_p]:my-2"
          >
            <h3 className="text-sm font-semibold">Analytics is unavailable</h3>
            <p>{state.error}</p>
            <button
              className="cursor-pointer rounded-[5px] border border-[#dce3de] bg-white px-[13px] py-[9px] text-[13px] font-semibold text-[#344c42] hover:bg-[#edf2ed] disabled:cursor-wait disabled:opacity-55"
              onClick={() => {
                setState({ loading: true });
                setAttempt((value) => value + 1);
              }}
            >
              Try again
            </button>
          </div>
        ) : null)}
      {data && (
        <div
          className={
            state.loading
              ? "pointer-events-none select-none opacity-45 transition-opacity duration-150 ease-in-out motion-reduce:transition-none"
              : "transition-opacity duration-150 ease-in-out motion-reduce:transition-none"
          }
          aria-busy={state.loading}
          inert={state.loading}
        >
          <div className="grid min-w-0 grid-cols-2 gap-px overflow-hidden rounded-lg border border-[#e0e7da] bg-[#e0e7da] sm:grid-cols-4">
            {[
              ["Total clicks", data.overview.totalClicks.toLocaleString()],
              [
                "Unique visitors",
                data.overview.uniqueVisitors.toLocaleString(),
              ],
              ["QR opens", data.overview.qrScans.toLocaleString()],
              [
                "Last click",
                data.overview.lastClick
                  ? relative(data.overview.lastClick)
                  : "No clicks yet",
              ],
            ].map(([title, value]) => (
              <div
                key={title}
                title={
                  title === "Unique visitors"
                    ? "Estimated unique browsers with an available visitor identifier."
                    : undefined
                }
                className="min-w-0 break-words bg-white px-3 py-4 sm:px-4 sm:py-5 [&_span]:mb-[14px] [&_span]:block [&_span]:text-[13px] [&_span]:text-[#85937c] [&_strong]:text-[26px] [&_strong]:font-medium [&_strong]:tracking-[-0.8px] last:[&_strong]:text-[19px]"
              >
                <span>{title}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          <section className="my-[22px] rounded-[7px] border border-[#e1e7dc] bg-white p-[22px] max-[680px]:p-[14px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Clicks over time</h3>
              <span className="text-[13px] leading-[1.7] text-[#829081]">
                UTC · {data.series.interval} buckets
              </span>
            </div>
            {data.overview.totalClicks === 0 && (
              <p className="text-[13px] leading-[1.7] text-[#829081]">
                No clicks in this range. Share your link to get started.
              </p>
            )}
            <div className="mt-5 h-52 w-full min-w-0 sm:h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.series.data}
                  margin={{ top: 16, right: 12, left: -24, bottom: 0 }}
                >
                  <CartesianGrid vertical={false} stroke="#e8eceb" />
                  <XAxis
                    dataKey="timestamp"
                    minTickGap={45}
                    tickFormatter={(value) =>
                      new Date(String(value)).toLocaleDateString("en", {
                        month: "short",
                        day: "numeric",
                        ...(data.series.interval === "hour"
                          ? { hour: "2-digit" }
                          : {}),
                        timeZone: "UTC",
                      })
                    }
                    tick={{ fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: "#edf2ef" }}
                    content={({ active, payload, label }) => {
                      const clicks = payload?.[0]?.value;
                      if (!active || typeof clicks !== "number" || !label)
                        return null;
                      return (
                        <div className="min-w-[145px] rounded-[9px] border border-[#e1e7e4] bg-white px-[13px] py-[10px] shadow-[0_3px_10px_#20352b14] [&_strong]:block [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:text-[#333] [&_span]:mt-[5px] [&_span]:block [&_span]:text-[13px] [&_span]:text-[#8794a5]">
                          <strong>
                            {clicks.toLocaleString()}{" "}
                            {clicks === 1 ? "click" : "clicks"}
                          </strong>
                          <span>
                            {new Date(String(label)).toLocaleDateString(
                              "en-US",
                              {
                                weekday: "short",
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                                timeZone: "UTC",
                              },
                            )}
                            {data.series.interval === "hour" &&
                              ` · ${new Date(String(label)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" })} UTC`}
                          </span>
                        </div>
                      );
                    }}
                  />
                  <Bar
                    isAnimationActive={false}
                    dataKey="clicks"
                    fill="#3b82f6"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={36}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            {groups.map((group, index) => (
              <section
                className="min-w-0 rounded-[7px] border border-[#e1e7dc] bg-white p-4 sm:p-[22px] [&_h3]:mb-5"
                key={group}
              >
                <h3 className="text-sm font-semibold">
                  {group === "countries"
                    ? "Top countries"
                    : group === "operating-systems"
                      ? "Operating systems"
                      : group[0]?.toUpperCase() + group.slice(1)}
                </h3>
                {data.groups[index]?.data.length ? (
                  data.groups[index]?.data.map((row, i) => {
                    const name =
                      row.country ??
                      row.referrer ??
                      row.device ??
                      row.source ??
                      row.browser ??
                      row.operatingSystem ??
                      "Unknown";
                    return (
                      <div
                        className="my-4 [&>div:first-child]:min-w-0 [&>div:first-child]:flex [&>div:first-child]:justify-between [&>div:first-child]:gap-[10px] [&>div:first-child]:text-[13px] [&>div:first-child]:wrap-anywhere [&_strong]:shrink-0 [&_strong]:whitespace-nowrap [&_strong]:font-medium [&_small]:ml-2 [&_small]:text-[#8a9980]"
                        key={`${name}-${i}`}
                      >
                        <div>
                          <span>
                            {group === "countries" ? (
                              <Country code={name} />
                            ) : (
                              name
                            )}
                          </span>
                          <strong>
                            {row.clicks.toLocaleString()}{" "}
                            <small>{row.percentage}%</small>
                          </strong>
                        </div>
                        <progress
                          max={100}
                          value={Math.min(100, row.percentage)}
                          aria-label={name + " percentage"}
                          className={`mt-2 block h-1 w-full appearance-none overflow-hidden rounded-sm border-0 bg-slate-100 [&::-webkit-progress-bar]:bg-slate-100 ${(group === "devices" || group === "sources" ? categoryTone[name] : groupTone[index]) ?? tones.slate}`}
                        />
                      </div>
                    );
                  })
                ) : (
                  <p className="text-[13px] leading-[1.7] text-[#829081]">
                    No data for this range.
                  </p>
                )}
              </section>
            ))}
          </div>
          <p className="my-[14px] text-[13px] leading-[1.7] text-[#8a9587]">
            Country, referrer and device information may be unavailable.
          </p>
        </div>
      )}
    </>
  );
}
