/**
 * Templates and checklists for the Research Hub and the Faculty Hub: the Ph.D./M.Phil. concept
 * note, the TETFund NRF concept note, journal submission and galley proof checks, PG admission
 * readiness, and what a CCMAS-style course outline holds. Word targets are guides, not rules: the
 * school's or the funder's own call always wins.
 */
import type { BuilderSection } from '@/services/documentDraft';
import type { ChecklistItem } from '@/ui/checklist';

/** A Ph.D. or M.Phil. concept note of about five pages. */
export const CONCEPT_NOTE: BuilderSection[] = [
  { id: 'background', heading: 'Background to the Study', guide: 'The problem area and why it matters now, moving from the general picture to your setting. Cite recent work.', words: 450 },
  { id: 'problem', heading: 'Statement of the Problem', guide: 'The specific problem, the evidence that it exists, and what happens if it is not studied.', words: 300 },
  { id: 'aim', heading: 'Aim and Objectives', guide: 'One aim and three to five specific, measurable objectives.', words: 150 },
  { id: 'questions', heading: 'Research Questions or Hypotheses', guide: 'One question per objective; null hypotheses for a quantitative design.', words: 120 },
  { id: 'literature', heading: 'Brief Review of Literature and the Gap', guide: 'The key concepts, the theory you lean on, the closest earlier studies, and the gap your study fills.', words: 600 },
  { id: 'method', heading: 'Methodology', guide: 'Design, study area, population, sample and sampling, instruments, validity and reliability, and how you will analyse the data.', words: 500 },
  { id: 'contribution', heading: 'Expected Contribution to Knowledge', guide: 'What your study will add that is not known now, and who will use it.', words: 150 },
  { id: 'plan', heading: 'Work Plan', guide: 'The main stages with rough timings, from literature review to submission.', words: 100 },
  { id: 'references', heading: 'References', guide: 'The works you cited, in your school’s referencing style. Use the citation helper to format them.' },
];

/** TETFund National Research Fund (NRF) concept note. The call sets the page limit and themes. */
export const NRF_NOTE: BuilderSection[] = [
  { id: 'theme', heading: 'Thematic Area', guide: 'The NRF thematic area your project answers, named exactly as the call lists it.', words: 30 },
  { id: 'background', heading: 'Background and Problem Statement', guide: 'The national problem, the evidence for it, and why research is the way to solve it.', words: 350 },
  { id: 'aim', heading: 'Aim and Objectives', guide: 'One aim and three to five objectives that the team can finish within the grant period.', words: 150 },
  { id: 'method', heading: 'Methodology', guide: 'How the team will reach each objective: design, sites, samples, tools, analysis, and any partners.', words: 400 },
  { id: 'outputs', heading: 'Expected Outputs and Impact', guide: 'Deliverables (products, prototypes, policies, publications, patents), who will use them, and how impact will be measured.', words: 250 },
  { id: 'team', heading: 'Research Team', guide: 'The principal investigator and co-investigators, their institutions and what each brings. Multidisciplinary teams are usually favoured.', words: 200 },
  { id: 'budget', heading: 'Budget Summary', guide: 'Main budget lines with amounts, within the ceiling in the call. Justify the large items.', words: 120 },
  { id: 'plan', heading: 'Work Plan', guide: 'Milestones by quarter or by month.', words: 100 },
];

/** Before sending a manuscript to a journal. */
export const JOURNAL_CHECKS: ChecklistItem[] = [
  { id: 'scope', label: 'The paper fits the journal’s aims and scope', detail: 'Read two or three recent papers from the journal.' },
  { id: 'indexed', label: 'The journal is genuine and indexed', detail: 'Check it in Scopus, Web of Science, DOAJ or AJOL, and that its website, editors and fees are real.' },
  { id: 'guide', label: 'The author guidelines are followed', detail: 'Word limit, structure, abstract length, keywords and file format.' },
  { id: 'style', label: 'References are in the journal’s style', detail: 'Every citation is in the list and every listed work is cited.' },
  { id: 'figures', label: 'Tables and figures are numbered, captioned and sharp' },
  { id: 'ethics', label: 'Ethics approval and consent are stated where needed' },
  { id: 'statements', label: 'Funding, conflict of interest and data availability statements are in' },
  { id: 'authors', label: 'Every co-author has approved the final version and the author order' },
  { id: 'orcid', label: 'Authors’ ORCID iDs and affiliations are correct' },
  { id: 'similarity', label: 'A similarity (plagiarism) check is done' },
  { id: 'cover', label: 'The cover letter says what is new and why it suits the journal' },
  { id: 'fees', label: 'You know the article processing charge, if any, before you submit' },
];

/** When the journal sends the galley (page) proof. */
export const GALLEY_CHECKS: ChecklistItem[] = [
  { id: 'queries', label: 'Every author query (AQ) is answered' },
  { id: 'names', label: 'Names, affiliations, emails and ORCID iDs are right' },
  { id: 'title', label: 'Title, abstract and keywords match the accepted version' },
  { id: 'symbols', label: 'Equations, symbols, units and special characters survived typesetting' },
  { id: 'tables', label: 'Tables and figures are complete, in order, and match their captions' },
  { id: 'refs', label: 'References and DOIs are complete and match the citations' },
  { id: 'funding', label: 'Funding and acknowledgements are there' },
  { id: 'only', label: 'Only errors are corrected: no new content', detail: 'Journals usually refuse new material at proof stage.' },
  { id: 'deadline', label: 'The corrections go back before the deadline', detail: 'Often within 48 hours.' },
];

/** Getting ready to apply to a PG school. */
export const PG_READINESS: { title: string; items: ChecklistItem[] }[] = [
  {
    title: 'Documents',
    items: [
      { id: 'degree', label: 'Degree certificate or statement of result' },
      { id: 'transcript', label: 'Academic transcript requested', detail: 'Your old school sends it to the PG school directly. Start early: it can take weeks.' },
      { id: 'olevel', label: "O'Level results (WAEC, NECO or NABTEB)" },
      { id: 'nysc', label: 'NYSC discharge or exemption certificate' },
      { id: 'birth', label: 'Birth certificate or age declaration' },
      { id: 'photo', label: 'Recent passport photographs' },
    ],
  },
  {
    title: 'Referees and supervisor',
    items: [
      { id: 'referees', label: 'Referees asked and agreed', detail: 'Most PG schools ask for three, usually lecturers who taught you.' },
      { id: 'referee-forms', label: 'Referee forms or emails sent to them' },
      { id: 'supervisor', label: 'A possible supervisor contacted', detail: 'Mostly for M.Phil. and Ph.D.: ask whether they can take a student in your area.' },
    ],
  },
  {
    title: 'Application',
    items: [
      { id: 'proposal', label: 'Research proposal or statement of purpose written' },
      { id: 'requirements', label: 'Programme requirements checked', detail: 'Class of degree, required courses, and whether a PGD comes first.' },
      { id: 'form', label: 'Form bought on the school’s official PG portal only', detail: 'Never pay an agent or a personal account.' },
      { id: 'test', label: 'Ready for the entrance test or interview' },
    ],
  },
];

/** What a CCMAS-aligned course outline covers, for the outline generator's prompt and the screen. */
export const OUTLINE_PARTS = [
  'Course code, title, units, level and status (core or elective)',
  'The course description, as the CCMAS gives it',
  'Learning outcomes the students can show by the end',
  'Fourteen weeks: each week’s topic, activities and reading',
  'Continuous assessment and the examination',
  'Textbooks and other reading',
];

/** Who the AI is when it helps write a thesis, dissertation, concept note or proposal. */
export const PG_WRITER_SYSTEM = [
  'You are an experienced Nigerian postgraduate supervisor helping a student write their research document.',
  'Write formal academic British English in clear paragraphs, at the level the degree expects, and keep to the structure Nigerian universities use.',
  "Build on the author's notes and keep their facts, meaning and references.",
  'Never invent references, authors, statistics, results or quotations. Where one is needed, write [reference needed] or [figure needed] so the author can add a real one.',
  'Where the author gives sources, cite them in the referencing style named in <about>.',
].join(' ');

/** Who the AI is when it helps an academic write a grant concept note or a reply to reviewers. */
export const GRANT_WRITER_SYSTEM = [
  'You are a senior Nigerian academic who has won and reviewed research grants, including TETFund National Research Fund awards.',
  'Write formal, specific and persuasive British English that a review panel can score quickly.',
  'Never invent references, statistics, team members, budgets or results. Where one is needed, write [to add] so the author fills it in.',
].join(' ');

/** The examiner panel's usual questions, by stage, to seed the defence practice. */
export const DEFENSE_STAGES = [
  { value: 'proposal', label: 'Proposal defence' },
  { value: 'seminar', label: 'Seminar or progress' },
  { value: 'final', label: 'Final (viva) defence' },
] as const;

export type DefenseStage = (typeof DEFENSE_STAGES)[number]['value'];
