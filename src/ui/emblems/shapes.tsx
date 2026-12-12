/**
 * The School Vault emblem set: two-colour line art on a 64 × 64 grid, drawn for this app (no
 * brand marks). Each shape gets its accent's `fg` for lines, a `tint` fill for soft areas, an
 * opaque `paper` for sheets that overlap, and `ink` (the canvas colour) for marks on `fg` fills.
 */
import type { ReactNode } from 'react';
import { Circle, Path, Rect } from 'react-native-svg';

export type EmblemPaint = { fg: string; tint: string; paper: string; ink: string };

const LINE = 2.5;
const DETAIL = 2;

/** An open book with a ribbon: books, the Study Notebook. */
function book({ fg, tint }: EmblemPaint) {
  return (
    <>
      <Path d="M32 21C27 17 19 16 11 18V47C19 45 27 46 32 50Z" fill={tint} stroke={fg} strokeWidth={LINE} strokeLinejoin="round" />
      <Path d="M32 21C37 17 45 16 53 18V47C45 45 37 46 32 50Z" fill={tint} stroke={fg} strokeWidth={LINE} strokeLinejoin="round" />
      <Path d="M32 21V50" stroke={fg} strokeWidth={LINE} strokeLinecap="round" />
      <Path
        d="M16 26C20 25.4 24 25.6 27 26.6M16 32C20 31.4 24 31.6 27 32.6M16 38C19 37.6 22 37.7 24 38.2M37 32.6C40 31.6 44 31.4 48 32M37 38.6C40 37.6 43 37.5 46 37.9"
        stroke={fg}
        strokeOpacity={0.6}
        strokeWidth={DETAIL}
        strokeLinecap="round"
        fill="none"
      />
      <Path d="M42 17.3V28.5L44.6 26.2L47.2 28.5V17.6" fill={fg} stroke={fg} strokeWidth={1.5} strokeLinejoin="round" />
    </>
  );
}

/** Two sheets with a tick badge: CBT, exam packs, results. */
function papers({ fg, tint, paper, ink }: EmblemPaint) {
  return (
    <>
      <Rect x={13} y={13} width={28} height={36} rx={4} transform="rotate(-9 27 31)" fill={tint} stroke={fg} strokeOpacity={0.55} strokeWidth={DETAIL} />
      <Rect x={20} y={14} width={28} height={36} rx={4} fill={paper} />
      <Rect x={20} y={14} width={28} height={36} rx={4} fill={tint} stroke={fg} strokeWidth={LINE} />
      <Path d="M26 24H42M26 30H42M26 36H35" stroke={fg} strokeOpacity={0.6} strokeWidth={DETAIL} strokeLinecap="round" />
      <Circle cx={46} cy={47} r={9.5} fill={fg} />
      <Path d="M41.7 47.2L44.8 50.3L50.4 44.2" stroke={ink} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>
  );
}

/** A four-point spark with a small one beside it: the AI Study Hub and AI results. */
function spark({ fg, tint }: EmblemPaint) {
  return (
    <>
      <Path
        d="M29 9C30.7 22.2 34.8 26.3 48 28C34.8 29.7 30.7 33.8 29 47C27.3 33.8 23.2 29.7 10 28C23.2 26.3 27.3 22.2 29 9Z"
        fill={tint}
        stroke={fg}
        strokeWidth={LINE}
        strokeLinejoin="round"
      />
      <Path d="M47 37C47.8 41.8 49.7 43.7 54.5 44.5C49.7 45.3 47.8 47.2 47 52C46.2 47.2 44.3 45.3 39.5 44.5C44.3 43.7 46.2 41.8 47 37Z" fill={fg} />
      <Circle cx={49} cy={15} r={2.6} fill={fg} opacity={0.7} />
    </>
  );
}

/** A map pin at the end of a dotted path: the campus map, location shares. */
function pinPath({ fg, tint }: EmblemPaint) {
  return (
    <>
      <Path d="M12 52C18 50 20 44 26 42C32 40 36 42 40 37" stroke={fg} strokeOpacity={0.65} strokeWidth={LINE} strokeDasharray="0.5 5.5" strokeLinecap="round" fill="none" />
      <Circle cx={12} cy={52} r={3.6} fill={fg} />
      <Path d="M42 8C34.8 8 29 13.6 29 20.6C29 30 42 40 42 40C42 40 55 30 55 20.6C55 13.6 49.2 8 42 8Z" fill={tint} stroke={fg} strokeWidth={LINE} strokeLinejoin="round" />
      <Circle cx={42} cy={20.5} r={5} fill={fg} />
    </>
  );
}

/** Two speech bubbles: chat, study rooms. */
function bubbles({ fg, tint, paper }: EmblemPaint) {
  const back = 'M28 11H50C53.3 11 56 13.7 56 17V29C56 32.3 53.3 35 50 35H48V41L41 35H28C24.7 35 22 32.3 22 29V17C22 13.7 24.7 11 28 11Z';
  const front = 'M14 25H36C39.3 25 42 27.7 42 31V43C42 46.3 39.3 49 36 49H22L15 55V49H14C10.7 49 8 46.3 8 43V31C8 27.7 10.7 25 14 25Z';
  return (
    <>
      <Path d={back} fill={tint} stroke={fg} strokeOpacity={0.55} strokeWidth={DETAIL} strokeLinejoin="round" />
      <Path d={front} fill={paper} />
      <Path d={front} fill={tint} stroke={fg} strokeWidth={LINE} strokeLinejoin="round" />
      <Circle cx={18} cy={37} r={2.4} fill={fg} />
      <Circle cx={25} cy={37} r={2.4} fill={fg} />
      <Circle cx={32} cy={37} r={2.4} fill={fg} />
    </>
  );
}

/** A page with a magnifier: ProfReady research, PDFs, the directory. */
function docSearch({ fg, tint, paper }: EmblemPaint) {
  const sheet = 'M17 8H36L47 19V50C47 52.2 45.2 54 43 54H17C14.8 54 13 52.2 13 50V12C13 9.8 14.8 8 17 8Z';
  return (
    <>
      <Path d={sheet} fill={paper} />
      <Path d={sheet} fill={tint} stroke={fg} strokeWidth={LINE} strokeLinejoin="round" />
      <Path d="M36 8V16C36 17.7 37.3 19 39 19H47" stroke={fg} strokeWidth={LINE} strokeLinejoin="round" fill="none" />
      <Path d="M19 26H33M19 32H36M19 38H27" stroke={fg} strokeOpacity={0.6} strokeWidth={DETAIL} strokeLinecap="round" />
      <Circle cx={40} cy={42} r={8} fill={paper} stroke={fg} strokeWidth={LINE} />
      <Path d="M46 48L53 55" stroke={fg} strokeWidth={4} strokeLinecap="round" />
    </>
  );
}

/** A calendar page with one day picked out: timetable and schedule shares. */
function calendar({ fg, tint, paper }: EmblemPaint) {
  return (
    <>
      <Rect x={10} y={14} width={44} height={40} rx={7} fill={paper} />
      <Path d="M10 21C10 17.1 13.1 14 17 14H47C50.9 14 54 17.1 54 21V25H10Z" fill={tint} />
      <Rect x={10} y={14} width={44} height={40} rx={7} fill="none" stroke={fg} strokeWidth={LINE} />
      <Path d="M22 9V18M42 9V18" stroke={fg} strokeWidth={3} strokeLinecap="round" />
      {[17, 28, 39].map((x) =>
        [31, 41].map((y) =>
          x === 39 && y === 41 ? null : <Rect key={`${x}-${y}`} x={x} y={y} width={8} height={6} rx={2} fill={fg} opacity={0.35} />,
        ),
      )}
      <Rect x={39} y={41} width={8} height={6} rx={2} fill={fg} />
    </>
  );
}

/** A mortarboard with a tassel: admissions, applicants. */
function cap({ fg, tint, paper }: EmblemPaint) {
  return (
    <>
      <Path d="M18 30V40C18 43 24.3 46 32 46C39.7 46 46 43 46 40V30" fill={paper} stroke={fg} strokeWidth={LINE} strokeLinejoin="round" />
      <Path d="M32 14L57 24.5L32 35L7 24.5Z" fill={paper} />
      <Path d="M32 14L57 24.5L32 35L7 24.5Z" fill={tint} stroke={fg} strokeWidth={LINE} strokeLinejoin="round" />
      <Path d="M51 27V40" stroke={fg} strokeWidth={DETAIL} strokeLinecap="round" />
      <Circle cx={51} cy={42.5} r={3} fill={fg} />
    </>
  );
}

/** A medal on two ribbon tails: scholarships, fellowships, awards. */
function award({ fg, tint, paper }: EmblemPaint) {
  return (
    <>
      <Path d="M25 36L19 54L26.5 51L30.5 57.5L34 41" fill={tint} stroke={fg} strokeWidth={DETAIL} strokeLinejoin="round" />
      <Path d="M39 36L45 54L37.5 51L33.5 57.5L30 41" fill={tint} stroke={fg} strokeWidth={DETAIL} strokeLinejoin="round" />
      <Circle cx={32} cy={25} r={15} fill={paper} />
      <Circle cx={32} cy={25} r={15} fill={tint} stroke={fg} strokeWidth={LINE} />
      <Path
        d="M32 16.5L34.6 21.8L40.4 22.6L36.2 26.7L37.2 32.5L32 29.8L26.8 32.5L27.8 26.7L23.6 22.6L29.4 21.8Z"
        fill={fg}
        stroke={fg}
        strokeWidth={1}
        strokeLinejoin="round"
      />
    </>
  );
}

/** A presentation board with a rising line: lecturers, teaching, promotion. */
function board({ fg, tint, paper }: EmblemPaint) {
  return (
    <>
      <Path d="M24 42L19 55M40 42L45 55M32 42V51" stroke={fg} strokeWidth={LINE} strokeLinecap="round" />
      <Rect x={9} y={11} width={46} height={31} rx={5} fill={paper} />
      <Rect x={9} y={11} width={46} height={31} rx={5} fill={tint} stroke={fg} strokeWidth={LINE} />
      <Path d="M16 34L24 26L31 30.5L40 20L48 23" stroke={fg} strokeWidth={LINE} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Circle cx={48} cy={23} r={3} fill={fg} />
    </>
  );
}

/** A key: portals and logins. */
function key({ fg, tint, paper }: EmblemPaint) {
  return (
    <>
      <Path d="M30 30L52 52M44 44L50 38M48 48L53 43" stroke={fg} strokeWidth={LINE + 0.5} strokeLinecap="round" />
      <Circle cx={22} cy={22} r={13} fill={paper} />
      <Circle cx={22} cy={22} r={13} fill={tint} stroke={fg} strokeWidth={LINE} />
      <Circle cx={18} cy={18} r={4} fill={fg} />
    </>
  );
}

/** A clipboard with two ticked rows and one open: task lists and study plans. */
function checklist({ fg, tint, paper, ink }: EmblemPaint) {
  return (
    <>
      <Rect x={14} y={13} width={36} height={42} rx={6} fill={paper} />
      <Rect x={14} y={13} width={36} height={42} rx={6} fill={tint} stroke={fg} strokeWidth={LINE} />
      <Rect x={24} y={9} width={16} height={8} rx={3} fill={paper} stroke={fg} strokeWidth={LINE} />
      {[25, 34].map((y) => (
        <Path key={y} d={`M20 ${y + 1}L22.6 ${y + 3.6}L27.4 ${y - 1.6}`} stroke={fg} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      ))}
      <Path d="M31 26H44M31 35H42" stroke={fg} strokeOpacity={0.6} strokeWidth={DETAIL} strokeLinecap="round" />
      <Rect x={19.5} y={41.5} width={8} height={8} rx={2} fill="none" stroke={fg} strokeOpacity={0.6} strokeWidth={DETAIL} />
      <Path d="M31 45.5H40" stroke={fg} strokeOpacity={0.6} strokeWidth={DETAIL} strokeLinecap="round" />
      <Circle cx={48} cy={48} r={8.5} fill={fg} />
      <Path d="M44.3 48.2L46.9 50.8L51.6 45.6" stroke={ink} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>
  );
}

/** A page with a folded corner and a label band: shared documents and PDFs. */
function docPage({ fg, tint, paper }: EmblemPaint) {
  return (
    <>
      <Path d="M17 10H38L49 21V52C49 54.2 47.2 56 45 56H17C14.8 56 13 54.2 13 52V14C13 11.8 14.8 10 17 10Z" fill={paper} />
      <Path d="M17 10H38L49 21V52C49 54.2 47.2 56 45 56H17C14.8 56 13 54.2 13 52V14C13 11.8 14.8 10 17 10Z" fill={tint} stroke={fg} strokeWidth={LINE} strokeLinejoin="round" />
      <Path d="M38 10V18C38 19.7 39.3 21 41 21H49" fill="none" stroke={fg} strokeWidth={LINE} strokeLinejoin="round" />
      <Path d="M20 28H38M20 34H42M20 40H34" stroke={fg} strokeOpacity={0.6} strokeWidth={DETAIL} strokeLinecap="round" />
      <Rect x={25} y={45} width={30} height={11} rx={3.5} fill={fg} />
      <Path d="M30 50.5H50" stroke={paper} strokeOpacity={0.9} strokeWidth={2.2} strokeLinecap="round" />
    </>
  );
}

export const SHAPES = { book, papers, spark, pinPath, bubbles, docSearch, calendar, cap, award, board, key, checklist, document: docPage } satisfies Record<
  string,
  (paint: EmblemPaint) => ReactNode
>;

export type EmblemName = keyof typeof SHAPES;
