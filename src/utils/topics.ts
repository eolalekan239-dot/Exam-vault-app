/**
 * Research topic ideas from the student's own variables, in the forms supervisors expect
 * ("Effect of X on Y in Z"), plus quick checks on a topic they already have. Works offline;
 * SchoolVault AI can go further.
 */

export type TopicInput = {
  /** What the study looks at as the cause: the independent variable. */
  cause: string;
  /** What it affects: the dependent variable. */
  outcome: string;
  /** Where or among whom: "Lagos State", "among undergraduates in Ibadan". */
  context: string;
  /** For secondary data: "2010–2024". */
  period?: string;
};

const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'between', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'with', 'among', 'within', 'across', 'per', 'vs', 'via']);

/** Title case that leaves acronyms (ICT, SMEs, COVID-19) and small joining words alone. */
export function titleCase(text: string) {
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word, i) => {
      if ((word.match(/[A-Z]/g) ?? []).length >= 2) return word;
      const lower = word.toLowerCase();
      if (i > 0 && SMALL.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

const PREPOSITION = /^(in|among|amongst|at|within|across|of|for|on)\b/i;
/** Words that mark a group of people ("undergraduates in Lagos"), which take "among", not "in". */
const PEOPLE =
  /\b(students|undergraduates|postgraduates|pupils|teachers|lecturers|farmers|women|men|youths?|workers|employees|staff|nurses|doctors|patients|traders|customers|residents|households|entrepreneurs|graduates|adolescents|children|mothers|parents|voters|users|consumers|artisans|servants|members|officers|managers|owners|people|retirees|athletes|bankers|accountants|journalists|pharmacists|midwives)\b/i;

function placePhrase(context: string) {
  const c = context.trim().replace(/\s+/g, ' ');
  if (!c) return '';
  if (PREPOSITION.test(c)) return ` ${titleCase(c).replace(/^\w+/, (w) => w.toLowerCase())}`;
  return ` ${PEOPLE.test(c) ? 'among' : 'in'} ${titleCase(c)}`;
}

function periodPhrase(period?: string) {
  const p = (period ?? '').trim().replace(/\s*[-–—]\s*/g, '–');
  return p ? ` (${p})` : '';
}

/** Topic ideas, the strongest forms first. */
export function suggestTopics(input: TopicInput): string[] {
  const x = titleCase(input.cause);
  const y = titleCase(input.outcome);
  const place = placePhrase(input.context);
  const when = periodPhrase(input.period);
  const bare = input.context.trim() ? titleCase(input.context.trim().replace(PREPOSITION, '').trim()) : '';
  const out: string[] = [];
  if (x && y) {
    out.push(
      `Effect of ${x} on ${y}${place}${when}`,
      `Relationship between ${x} and ${y}${place}${when}`,
      `Influence of ${x} on ${y}${place}${when}`,
      `Assessment of the Impact of ${x} on ${y}${place}${when}`,
    );
    if (bare) out.push(`${x} and ${y}: A Study of ${bare}${when}`);
  }
  if (y) out.push(`Determinants of ${y}${place}${when}`, `Factors Influencing ${y}${place}${when}`);
  if (x) out.push(`An Evaluation of ${x}${place}${when}`, `Challenges and Prospects of ${x}${place}`);
  return [...new Set(out)];
}

export type TopicCheck = { ok: boolean; text: string };

/** Quick checks a supervisor would make on a topic. */
export function checkTopic(topic: string): TopicCheck[] {
  const t = topic.trim();
  if (!t) return [];
  const words = t.split(/\s+/).length;
  const checks: TopicCheck[] = [];
  if (words < 6) checks.push({ ok: false, text: 'Very short, so probably too broad. Name the variables, the place and, for secondary data, the period.' });
  else if (words > 25) checks.push({ ok: false, text: `${words} words is long. Most good topics fit in 10 to 20.` });
  else checks.push({ ok: true, text: `${words} words: a workable length.` });
  if (/\b(effect|impact|influence|relationship|role|determinants?|factors|assessment|evaluation|analysis|comparative|correlat\w*)\b/i.test(t)) {
    checks.push({ ok: true, text: 'It says what kind of study it is (effect, relationship, assessment…).' });
  } else {
    checks.push({ ok: false, text: "Say what you will measure: 'Effect of X on Y' or 'Relationship between X and Y' makes the variables clear." });
  }
  if (/\b(in|among|amongst|at|within|across)\s+\S/i.test(t) || /:\s*a\s+(case\s+)?study\s+of/i.test(t)) {
    checks.push({ ok: true, text: 'It names where or among whom the study happens.' });
  } else {
    checks.push({ ok: false, text: 'Add where or among whom: a state, a school, a firm or a group of people.' });
  }
  if (/\b(19|20)\d\d\b/.test(t)) checks.push({ ok: true, text: 'It gives a period, which keeps secondary data manageable.' });
  if (/\b(nigeria|africa|world|global)\b/i.test(t) && !/\b(state|local government|lga|university|polytechnic|college|company|bank|firm|ltd|plc|hospital|school)\b/i.test(t)) {
    checks.push({ ok: false, text: 'A whole country or region is a big field for one student. A state, sector or institution is easier to cover well.' });
  }
  return checks;
}
