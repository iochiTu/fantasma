import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useFormat } from "./ui";

/**
 * Daily bars, one series or stacked. One y-axis, recessive grid, rounded data ends on the outer segment, a 2px
 * surface gap between stacked segments, a hover/focus tooltip listing every series of the day, a legend for
 * two or more series, and a table view so no value needs the pointer or color to be read.
 */
export type Series = { key: string; label: string; color: string; values: number[] };

const HEIGHT = 180;
const PAD = { top: 8, right: 8, bottom: 24, left: 44 };
const GAP = 2;

/** 0, then 3–5 round steps up to the largest value; whole-number steps for counts. */
function ticks(max: number, integer: boolean): number[] {
    if (max <= 0) return [0, 1];
    const rough = max / 4;
    const power = 10 ** Math.floor(Math.log10(rough));
    const steps = integer ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
    let step = steps.map((m) => m * power).find((candidate) => candidate >= rough) ?? 10 * power;
    if (integer) step = Math.max(1, Math.round(step));
    const out: number[] = [];
    // Multiply rather than add, so fractional steps don't drift (0.1 + 0.2 …).
    for (let index = 0; out.length === 0 || out.at(-1)! < max; index++) out.push(Number((index * step).toPrecision(12)));
    return out;
}

/** A bar with only its top corners rounded, standing on the baseline. */
function barPath(x: number, y: number, w: number, h: number, r: number): string {
    if (h <= 0) return "";
    const radius = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + radius}Q${x},${y} ${x + radius},${y}H${x + w - radius}Q${x + w},${y} ${x + w},${y + radius}V${y + h}Z`;
}

/**
 * `dates` are bucket keys: days ("2026-12-14") or, with bucket="hour", hours ("2026-12-14T09"). `integer` keeps
 * the axis on whole numbers (counts); `format` writes values on the axis, in the tooltip and in the table.
 */
export function BarChart({ title, dates, series, format: formatValue, bucket = "day", integer = false }: {
    title: string; dates: string[]; series: Series[]; format?: (value: number) => string; bucket?: "day" | "hour"; integer?: boolean;
}) {
    const { t } = useTranslation("admin");
    const format = useFormat();
    const axisValue = formatValue ?? format.compact;
    const valueText = formatValue ?? format.n;
    const label = bucket === "hour" ? format.hour : format.day;
    const [asTable, setAsTable] = useState(false);
    const [width, setWidth] = useState(600);
    const [active, setActive] = useState<number | null>(null);
    const box = useRef<HTMLDivElement>(null);
    const id = useId();

    useEffect(() => {
        const element = box.current;
        if (!element) return;
        const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry.contentRect.width)));
        observer.observe(element);
        return () => observer.disconnect();
    }, [asTable]);

    const totals = useMemo(() => dates.map((_, index) => series.reduce((sum, s) => sum + (s.values[index] ?? 0), 0)), [dates, series]);
    const scale = ticks(Math.max(0, ...totals), integer);
    // Nothing to plot: only the baseline gets a label, and the plot says so.
    const empty = totals.every((total) => total <= 0);
    const top = scale.at(-1)!;
    const plotW = width - PAD.left - PAD.right;
    const plotH = HEIGHT - PAD.top - PAD.bottom;
    const slot = plotW / Math.max(1, dates.length);
    const barW = Math.max(2, Math.min(28, slot * 0.68));
    const y = (value: number) => PAD.top + plotH - (value / top) * plotH;
    // Label the first, last and a few days between, so labels never collide.
    const every = Math.max(1, Math.ceil(dates.length / Math.max(2, Math.floor(plotW / 72))));

    const onKey = (event: KeyboardEvent, index: number) => {
        const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : undefined;
        if (next === undefined || next < 0 || next >= dates.length) return;
        event.preventDefault();
        (box.current?.querySelector(`[data-index="${next}"]`) as SVGElement | null)?.focus();
    };

    return (
        <figure className="card" style={{ margin: 0 }} aria-labelledby={`${id}-title`}>
            <div className="card-head">
                <h2 id={`${id}-title`}>{title}</h2>
                <button type="button" className="link small" onClick={() => setAsTable((value) => !value)}>{asTable ? t("chart.showChart") : t("chart.showTable")}</button>
            </div>
            {series.length > 1 && (
                <div className="chart-legend" aria-label={t("chart.legend")}>
                    {series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}
                </div>
            )}
            {asTable ? (
                <div className="table-wrap" style={{ maxHeight: HEIGHT + 40, overflowY: "auto" }}>
                    <table>
                        <thead>
                            <tr><th>{t(bucket === "hour" ? "chart.time" : "chart.date")}</th>{series.map((s) => <th key={s.key} className="num">{s.label}</th>)}{series.length > 1 && <th className="num">{t("chart.total")}</th>}</tr>
                        </thead>
                        <tbody>
                            {dates.map((date, index) => (
                                <tr key={date}>
                                    <td>{label(date)}</td>
                                    {series.map((s) => <td key={s.key} className="num">{valueText(s.values[index] ?? 0)}</td>)}
                                    {series.length > 1 && <td className="num">{valueText(totals[index])}</td>}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <div className="chart" ref={box} onPointerLeave={() => setActive(null)}>
                    <svg viewBox={`0 0 ${width} ${HEIGHT}`} height={HEIGHT} role="img" aria-label={title}>
                        <g className="axis">
                            {scale.map((value) => (
                                <g key={value}>
                                    <line className={value === 0 ? "baseline" : "gridline"} x1={PAD.left} x2={width - PAD.right} y1={y(value)} y2={y(value)} />
                                    {(!empty || value === 0) && <text x={PAD.left - 8} y={y(value)} dy="0.32em" textAnchor="end">{axisValue(value)}</text>}
                                </g>
                            ))}
                            {dates.map((date, index) => (index % every === 0 || index === dates.length - 1) && (index === dates.length - 1 || dates.length - 1 - index >= every / 2) ? (
                                <text key={date} x={PAD.left + slot * index + slot / 2} y={HEIGHT - 6} textAnchor="middle">{label(date)}</text>
                            ) : null)}
                            {empty && <text className="chart-empty" x={PAD.left + plotW / 2} y={PAD.top + plotH / 2} textAnchor="middle">{t("chart.empty")}</text>}
                        </g>
                        {dates.map((date, index) => {
                            const x = PAD.left + slot * index + (slot - barW) / 2;
                            let base = 0;
                            const segments = series.map((s, position) => {
                                const value = s.values[index] ?? 0;
                                if (value <= 0) return null;
                                const y0 = y(base), y1 = y(base + value);
                                base += value;
                                const outermost = series.slice(position + 1).every((later) => (later.values[index] ?? 0) <= 0);
                                // The surface gap sits between segments, never against the baseline.
                                const gap = position > 0 && y0 - y1 > GAP ? GAP : 0;
                                const h = Math.max(1, y0 - y1 - gap);
                                return outermost
                                    ? <path key={s.key} d={barPath(x, y1, barW, h, 4)} fill={s.color} />
                                    : <rect key={s.key} x={x} y={y1} width={barW} height={h} fill={s.color} />;
                            });
                            return (
                                <g key={date}>
                                    {segments}
                                    <rect
                                        className="hit" data-index={index} x={PAD.left + slot * index} y={PAD.top} width={slot} height={plotH} tabIndex={0}
                                        aria-label={`${label(date)}: ${series.map((s) => `${s.label} ${valueText(s.values[index] ?? 0)}`).join(", ")}`}
                                        onPointerEnter={() => setActive(index)} onFocus={() => setActive(index)} onBlur={() => setActive(null)} onKeyDown={(event) => onKey(event, index)}
                                    />
                                </g>
                            );
                        })}
                    </svg>
                    {active !== null && (
                        <div className="tooltip" role="presentation" style={{
                            top: PAD.top,
                            ...(PAD.left + slot * active > width / 2 ? { right: width - (PAD.left + slot * active) + 8 } : { left: PAD.left + slot * (active + 1) + 8 }),
                        }}>
                            <div className="t-date">{label(dates[active])}</div>
                            {series.map((s) => (
                                <div className="t-row" key={s.key}>
                                    <span className="t-key"><i style={{ background: s.color }} />{s.label}</span>
                                    <b>{valueText(s.values[active] ?? 0)}</b>
                                </div>
                            ))}
                            {series.length > 1 && <div className="t-row"><span className="t-key">{t("chart.total")}</span><b>{valueText(totals[active])}</b></div>}
                        </div>
                    )}
                </div>
            )}
        </figure>
    );
}
