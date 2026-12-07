/**
 * Thesis, dissertation and project templates in the five-chapter form most Nigerian
 * universities and polytechnics use, with a short guide under each heading. Departments
 * differ, so the app reminds students to check their own guidelines.
 */

export type TemplateSection = { heading: string; guide: string };
export type TemplateChapter = { id: string; title: string; summary: string; sections: TemplateSection[] };

export const FRONT_MATTER: TemplateSection[] = [
  { heading: 'Title Page', guide: 'Full title, your name and matric number, the degree, department, faculty, school and month and year of submission.' },
  { heading: 'Certification / Approval Page', guide: 'A statement that you carried out the work, signed by your supervisor, head of department and (for a thesis) the external examiner.' },
  { heading: 'Dedication', guide: 'One or two lines.' },
  { heading: 'Acknowledgements', guide: 'Thank your supervisor, lecturers, respondents, family and anyone who helped.' },
  {
    heading: 'Abstract',
    guide:
      "One paragraph: the problem, aim, design, population and sample, instrument, analysis, main findings, conclusion and key recommendation. Check your school's word limit (often 250 to 500 words).",
  },
  { heading: 'Table of Contents', guide: 'Every heading with its page number.' },
  { heading: 'List of Tables / List of Figures', guide: 'Each table and figure with its number, title and page.' },
];

export const THESIS_CHAPTERS: TemplateChapter[] = [
  {
    id: 'ch1',
    title: 'Chapter One: Introduction',
    summary: 'What you are studying, why it matters, and exactly what you will find out.',
    sections: [
      {
        heading: 'Background to the Study',
        guide:
          'Introduce the subject from the general to the specific: the problem area, why it matters worldwide, in Nigeria and in your study area, and what is already known. End by pointing to the gap your study addresses.',
      },
      {
        heading: 'Statement of the Problem',
        guide:
          'State the specific problem in one or two paragraphs: what is wrong or unknown, the evidence that it exists (figures, reports, earlier studies), and what happens if it is left unaddressed.',
      },
      {
        heading: 'Aim and Objectives of the Study',
        guide:
          'One broad aim, then three to five specific objectives, each starting with an action verb (to examine, to determine, to assess…). Each objective should match a research question and, where used, a hypothesis.',
      },
      { heading: 'Research Questions', guide: 'Turn each objective into a question you can answer with the data you will collect.' },
      {
        heading: 'Research Hypotheses',
        guide:
          "For a quantitative study, state the null hypotheses (H₀) you will test, for example: 'There is no significant relationship between X and Y.' Qualitative studies usually leave this out.",
      },
      { heading: 'Significance of the Study', guide: 'Who benefits from the findings (students, policymakers, practitioners, researchers) and how.' },
      { heading: 'Scope of the Study', guide: 'The boundaries: subject, variables, location, population and period covered.' },
      {
        heading: 'Limitations of the Study',
        guide: 'Constraints that may affect the findings (time, funds, access to data, sample size) and how you reduced their effect.',
      },
      { heading: 'Definition of Terms', guide: 'Key terms as you use them in this study (operational definitions).' },
    ],
  },
  {
    id: 'ch2',
    title: 'Chapter Two: Review of Related Literature',
    summary: 'What others have written, the theory you build on, and the gap you fill.',
    sections: [
      { heading: 'Introduction', guide: 'A few lines on what the chapter covers.' },
      {
        heading: 'Conceptual Review',
        guide:
          'Explain the main concepts and variables, how other authors define them and how they relate. A simple diagram of how your variables connect (a conceptual framework) often helps.',
      },
      {
        heading: 'Theoretical Framework',
        guide: 'The theory or theories your study rests on: who propounded them, their main assumptions, their criticisms, and why they fit your study.',
      },
      {
        heading: 'Empirical Review',
        guide:
          'Earlier studies close to yours: author and year, aim, method, sample and findings. Group them by objective or variable instead of listing them one after another.',
      },
      {
        heading: 'Summary of Literature and Gap',
        guide: 'What the literature shows overall, and the gap (place, period, method or variables) your study fills.',
      },
    ],
  },
  {
    id: 'ch3',
    title: 'Chapter Three: Research Methodology',
    summary: 'How you collected and analysed your data, in enough detail for someone to repeat it.',
    sections: [
      { heading: 'Introduction', guide: 'A few lines on what the chapter covers.' },
      {
        heading: 'Research Design',
        guide: 'Name the design (survey, experimental, quasi-experimental, correlational, case study, ex post facto…) and why it suits your objectives.',
      },
      { heading: 'Area of Study', guide: 'Where the study takes place and why it suits the study.' },
      { heading: 'Population of the Study', guide: 'The whole group your findings apply to, with numbers and where the numbers come from.' },
      {
        heading: 'Sample Size and Sampling Technique',
        guide:
          'The sample size and how you arrived at it (for example Taro Yamane or Krejcie and Morgan), and how participants were chosen (simple random, stratified, purposive…).',
      },
      {
        heading: 'Instrument for Data Collection',
        guide: 'The questionnaire, interview guide, test or data sheet: its sections and response scale (for example a four-point Likert scale).',
      },
      {
        heading: 'Validity of the Instrument',
        guide: 'How experts (often your supervisor and two others) checked that the instrument measures what it should (face and content validity).',
      },
      {
        heading: 'Reliability of the Instrument',
        guide: "The pilot test and the reliability coefficient (for example Cronbach's alpha; 0.70 or above is commonly accepted).",
      },
      { heading: 'Method of Data Collection', guide: 'How the instrument was given out and collected, by whom, and how many came back.' },
      {
        heading: 'Method of Data Analysis',
        guide:
          'The statistics for each research question and hypothesis (mean and standard deviation, chi-square, correlation, regression, t-test, ANOVA…), the decision rule, the level of significance (usually 0.05) and the software (for example SPSS).',
      },
      { heading: 'Ethical Considerations', guide: "Informed consent, confidentiality, and approval from the ethics committee where your school requires it." },
    ],
  },
  {
    id: 'ch4',
    title: 'Chapter Four: Data Presentation, Analysis and Discussion',
    summary: 'Your results, one research question and hypothesis at a time, and what they mean.',
    sections: [
      { heading: 'Introduction', guide: 'A few lines on what the chapter covers.' },
      { heading: 'Response Rate and Demographic Data', guide: "How many responses you analysed, and the respondents' details, in tables or charts." },
      { heading: 'Answers to the Research Questions', guide: 'Each research question in turn: the table, then a short interpretation.' },
      { heading: 'Test of Hypotheses', guide: 'For each hypothesis: the test result, the decision (reject or do not reject H₀) and what it means.' },
      {
        heading: 'Discussion of Findings',
        guide: 'What the results mean, compared with the studies and theory in Chapter Two: where they agree, where they differ, and why.',
      },
    ],
  },
  {
    id: 'ch5',
    title: 'Chapter Five: Summary, Conclusion and Recommendations',
    summary: 'What you found, what it means, and what should be done about it.',
    sections: [
      { heading: 'Summary of the Study', guide: 'Briefly restate the problem, method and main findings, one finding per objective.' },
      { heading: 'Conclusion', guide: 'What the findings mean together, answering the aim of the study. No new results here.' },
      { heading: 'Recommendations', guide: 'Practical recommendations drawn from your findings, each saying who should act.' },
      { heading: 'Contribution to Knowledge', guide: 'Mainly for a Master’s or PhD: what your study adds that was not known before.' },
      { heading: 'Suggestions for Further Studies', guide: 'Areas your study did not cover that others can take up.' },
    ],
  },
];

export const BACK_MATTER: TemplateSection[] = [
  { heading: 'References', guide: "Every source cited in the text, in your department's style (APA and Harvard are common). The citation helper formats them." },
  { heading: 'Appendices', guide: 'The questionnaire or interview guide, introduction and consent letters, and extra tables.' },
];

export const PROPOSAL: TemplateChapter[] = [
  {
    id: 'p1',
    title: '1. Introduction',
    summary: 'The problem and what the study will find out.',
    sections: [
      { heading: 'Background to the Study', guide: 'The problem area and why it matters, from the general to your study area.' },
      { heading: 'Statement of the Problem', guide: 'The specific problem, with evidence that it exists.' },
      { heading: 'Aim and Objectives', guide: 'One aim, three to five specific objectives.' },
      { heading: 'Research Questions and Hypotheses', guide: 'One research question per objective; null hypotheses for a quantitative study.' },
      { heading: 'Significance of the Study', guide: 'Who benefits and how.' },
      { heading: 'Scope of the Study', guide: 'Variables, location, population and period covered.' },
    ],
  },
  {
    id: 'p2',
    title: '2. Brief Literature Review',
    summary: 'Enough to show you know the field and where the gap is.',
    sections: [
      { heading: 'Conceptual Review', guide: 'The key concepts and how they relate.' },
      { heading: 'Theoretical Framework', guide: 'The theory the study rests on and why it fits.' },
      { heading: 'Empirical Review and Gap', guide: 'The closest earlier studies and the gap this study fills.' },
    ],
  },
  {
    id: 'p3',
    title: '3. Methodology',
    summary: 'How the study will be done.',
    sections: [
      { heading: 'Research Design', guide: 'The design and why it suits the objectives.' },
      { heading: 'Area, Population and Sample', guide: 'Where, who, how many, and how they will be chosen.' },
      { heading: 'Instrument, Validity and Reliability', guide: 'What you will use to collect data and how you will check it.' },
      { heading: 'Method of Data Analysis', guide: 'The statistics for each question and hypothesis, and the software.' },
    ],
  },
  {
    id: 'p4',
    title: '4. Work Plan and Budget',
    summary: 'When each part will be done, and what it will cost if your school asks.',
    sections: [
      { heading: 'Work Plan', guide: 'A month-by-month plan: proposal defence, data collection, analysis, writing each chapter, final submission.' },
      { heading: 'Budget', guide: 'Printing, transport, data collection, analysis and binding, if your school asks for one.' },
    ],
  },
];

const numbered = (chapterNumber: number | null, sections: TemplateSection[], guides: boolean) =>
  sections
    .map((s, i) => `${chapterNumber ? `${chapterNumber}.${i + 1} ` : ''}${s.heading}${guides ? `\n[${s.guide}]` : ''}`)
    .join('\n\n');

/** A chapter as plain text, ready to paste into a document. */
export function chapterText(chapter: TemplateChapter, number: number, guides = true) {
  return `${chapter.title.toUpperCase()}\n\n${numbered(number, chapter.sections, guides)}`;
}

/** The whole outline: front matter, the chapters and the back matter. */
export function thesisText(title: string, guides = true) {
  return [
    title.trim() ? title.trim().toUpperCase() : 'TITLE OF THE STUDY',
    numbered(null, FRONT_MATTER, guides),
    ...THESIS_CHAPTERS.map((c, i) => chapterText(c, i + 1, guides)),
    numbered(null, BACK_MATTER, guides),
  ].join('\n\n\n');
}

export function proposalText(title: string, guides = true) {
  return [
    title.trim() ? title.trim().toUpperCase() : 'WORKING TITLE',
    ...PROPOSAL.map((c, i) => `${c.title.toUpperCase()}\n\n${numbered(i + 1, c.sections, guides)}`),
    `REFERENCES${guides ? '\n[Every source cited, in your department’s style.]' : ''}`,
  ].join('\n\n\n');
}
