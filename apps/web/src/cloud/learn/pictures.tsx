import type { LessonPicture } from "@fantasmai/contracts";
import type { ReactNode } from "react";

/**
 * The drawings of the lessons: a few plain shapes on a dark frame, without words, so that they are right in every language. The yellow one is
 * what the sentence beside it is about.
 */
const PAPER = "#e9edf0", GREY = "#76838d", DARK = "#2a3036", MARK = "#ffcb1f", INK = "#14181c";

const box = (x: number, y: number, width: number, height: number, fill = PAPER, rx = 3) => <rect x={x} y={y} width={width} height={height} rx={rx} fill={fill} />;
const line = (x: number, y: number, width: number, fill = GREY) => <rect x={x} y={y} width={width} height={4} rx={2} fill={fill} />;
const edge = (x: number, y: number, width: number, height: number, stroke = MARK) => <rect x={x} y={y} width={width} height={height} rx={3} fill="none" stroke={stroke} strokeWidth={4} />;
const play = (x: number, y: number, size: number, fill = MARK) => <path d={`M${x} ${y}l${size} ${size * .6}l${-size} ${size * .6}z`} fill={fill} />;
const down = (x: number, y: number, fill = INK) => <path d={`M${x} ${y}v16m-8-8l8 8l8-8m-18 14h20`} fill="none" stroke={fill} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />;
const tick = (x: number, y: number, stroke = INK) => <path d={`M${x} ${y}l5 5l10-11`} fill="none" stroke={stroke} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />;
const dot = (x: number, y: number, on = false) => <circle cx={x} cy={y} r={5} fill={on ? MARK : "none"} stroke={on ? MARK : GREY} strokeWidth={3} />;
/** A hill and a sun: some picture. */
const scene = (x: number, y: number, width: number, height: number) => <g><rect x={x} y={y} width={width} height={height} rx={2} fill={DARK} /><circle cx={x + width * .7} cy={y + height * .3} r={width * .12} fill={PAPER} /><path d={`M${x} ${y + height}v${-height * .3}l${width * .4} ${-height * .25}l${width * .6} ${height * .4}v${height * .15}z`} fill={GREY} /></g>;
const frames = (extra?: (index: number, x: number) => ReactNode) => [0, 1, 2, 3].map((index) => { const x = 14 + index * 34; return <g key={index}>{scene(x, 26, 30, 53)}{line(x, 85, 24)}{line(x, 93, 16)}{extra?.(index, x)}</g>; });

const DRAWINGS: Record<LessonPicture, ReactNode> = {
    box: <>{box(16, 24, 128, 52)}{line(26, 36, 96, INK)}{line(26, 46, 70, INK)}{box(16, 84, 58, 18, MARK)}{line(26, 91, 38, INK)}</>,
    strip: <>{frames()}{edge(12, 24, 136, 77, GREY)}</>,
    price: <>{box(20, 18, 120, 58)}{[27, 46, 65].map((y, index) => <g key={y}><circle cx={32} cy={y} r={4.5} fill={index === 0 ? INK : "none"} stroke={INK} strokeWidth={2.5} />{line(44, y - 2, 50)}{line(116, y - 2, 14, INK)}</g>)}{box(20, 84, 78, 20, MARK)}{line(30, 92, 36, INK)}{line(72, 92, 14, INK)}</>,
    player: <>{scene(56, 12, 48, 86)}{play(72, 42, 20)}{line(56, 104, 48)}{line(56, 104, 22, MARK)}</>,
    ring: <>{frames((index, x) => index === 1 ? edge(x - 1, 25, 32, 55) : null)}</>,
    edit: <>{scene(20, 22, 40, 71)}{line(72, 30, 64)}{line(72, 40, 50)}{edge(70, 54, 72, 30)}{line(78, 63, 44, PAPER)}<rect x={78} y={71} width={2.5} height={9} fill={PAPER} /></>,
    versions: <>{scene(26, 22, 42, 75)}{play(40, 50, 14, PAPER)}{scene(92, 22, 42, 75)}{play(106, 50, 14)}{edge(90, 20, 46, 79)}</>,
    save: <>{scene(26, 18, 46, 82)}{play(42, 48, 16, PAPER)}<circle cx={112} cy={59} r={26} fill={MARK} />{down(112, 46)}</>,
    copy: <>{box(38, 34, 74, 66, GREY)}{box(50, 20, 74, 66)}{line(60, 34, 52, INK)}{line(60, 46, 44, INK)}{line(60, 58, 52, INK)}{box(60, 69, 26, 9, MARK)}</>,
    upload: <>{box(52, 10, 56, 100, PAPER, 8)}{scene(59, 20, 42, 56)}{box(59, 84, 42, 16, MARK)}<path d="M80 97v-9m-5 4l5-5l5 5" fill="none" stroke={INK} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" /></>,
    form: <>{box(26, 14, 108, 92)}{line(38, 26, 46, INK)}<rect x={38} y={40} width={84} height={16} rx={3} fill="none" stroke={GREY} strokeWidth={2.5} />{line(44, 46, 60, INK)}<rect x={38} y={62} width={84} height={16} rx={3} fill="none" stroke={GREY} strokeWidth={2.5} />{line(44, 68, 40, INK)}{box(88, 85, 34, 14, MARK)}</>,
    limit: <>{box(26, 14, 108, 92)}{line(38, 26, 60, INK)}{[46, 64].map((y, index) => <g key={y}><circle cx={44} cy={y} r={5} fill={index === 0 ? INK : "none"} stroke={INK} strokeWidth={2.5} />{line(56, y - 2, 40)}</g>)}{box(38, 80, 44, 16, MARK)}{tick(52, 88)}</>,
    ask: <>{box(48, 20, 92, 28, MARK, 10)}{line(60, 32, 66, INK)}{box(20, 58, 96, 42, PAPER, 10)}{line(32, 68, 68)}{line(32, 78, 54)}{line(32, 88, 62)}</>,
    chat: <>{box(20, 18, 120, 84)}{box(56, 28, 74, 24, MARK, 8)}{line(66, 38, 54, INK)}<rect x={30} y={78} width={100} height={15} rx={7} fill="none" stroke={GREY} strokeWidth={2.5} /></>,
    arrives: <>{box(10, 32, 48, 56, PAPER, 8)}{line(18, 44, 32)}{line(18, 54, 24)}{line(18, 64, 30)}<path d="M66 60h22m-7-7l7 7l-7 7" fill="none" stroke={MARK} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />{scene(98, 20, 24, 42)}{scene(126, 20, 24, 42)}{box(98, 66, 24, 34, DARK)}{box(126, 66, 24, 34, DARK)}</>,
    paste: <>{box(24, 18, 112, 84)}{line(36, 30, 84, INK)}{line(36, 41, 70, INK)}{line(36, 52, 88, INK)}{line(36, 63, 52, INK)}{edge(24, 18, 112, 84)}{box(36, 80, 48, 13, MARK)}</>,
    connector: <>{box(20, 16, 120, 88)}{line(32, 28, 40, INK)}<circle cx={122} cy={31} r={10} fill={MARK} /><path d="M122 26v10m-5-5h10" stroke={INK} strokeWidth={3} strokeLinecap="round" /><rect x={32} y={50} width={96} height={18} rx={3} fill="none" stroke={GREY} strokeWidth={2.5} />{line(40, 57, 70, INK)}{line(32, 80, 56)}</>,
    moments: <>{scene(30, 14, 100, 56)}{box(16, 82, 128, 16, DARK)}{box(34, 82, 22, 16, MARK)}{box(72, 82, 18, 16, MARK)}{box(112, 82, 20, 16, MARK)}</>,
    captions: <>{scene(56, 10, 52, 92)}{box(62, 74, 40, 8, PAPER, 2)}{box(68, 85, 28, 8, MARK, 2)}</>,
    places: <>{box(18, 34, 56, 38)}{box(10, 76, 72, 7, GREY)}{line(28, 50, 34)}<path d="M100 78a14 14 0 0 1 2-28a19 19 0 0 1 36 4a12 12 0 0 1 0 24z" fill={MARK} /></>,
    backup: <>{box(14, 30, 30, 22, GREY)}{box(14, 58, 30, 22, GREY)}<path d="M54 55h22m-7-7l7 7l-7 7" fill="none" stroke={PAPER} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />{box(90, 20, 52, 74, MARK)}{down(116, 44)}</>,
    list: <>{[18, 46, 74].map((y, index) => <g key={y}>{scene(22, y, 14, 24)}{line(46, y + 6, [70, 54, 62][index]!, PAPER)}{line(46, y + 15, 34)}{dot(136, y + 12, index === 1)}</g>)}</>,
};

export function LessonDrawing({ picture }: { picture: LessonPicture }) {
    return <svg viewBox="0 0 160 120" className="fm-drawing" aria-hidden focusable="false">{DRAWINGS[picture]}</svg>;
}
