/**
 * The exams the Applicant workspace practises, as the question bank names them, and how they map
 * to ALOC's exam names and the app's pre-degree programmes.
 */
import type { PredegreeExam } from '@/data/directEntry';
import type { AlocExam } from '@/services/questionBank';

export type ApplicantExam = 'JAMB' | 'WAEC' | 'NECO' | 'POST_UTME' | 'IJMB' | 'JUPEB' | 'NCE' | 'PRE_DEGREE';

export const ALOC_EXAM_OF: Partial<Record<ApplicantExam, AlocExam>> = { JAMB: 'jamb', WAEC: 'waec', NECO: 'neco', POST_UTME: 'post_utme' };

export const EXAM_OF_ALOC: Record<AlocExam, ApplicantExam> = { jamb: 'JAMB', waec: 'WAEC', neco: 'NECO', post_utme: 'POST_UTME' };

export const EXAM_OF_PREDEGREE: Record<PredegreeExam, ApplicantExam> = { ijmb: 'IJMB', jupeb: 'JUPEB', nce: 'NCE', predegree: 'PRE_DEGREE' };

export const EXAM_LABEL: Record<ApplicantExam, string> = {
  JAMB: 'JAMB (UTME)',
  WAEC: 'WAEC',
  NECO: 'NECO',
  POST_UTME: 'Post-UTME',
  IJMB: 'IJMB',
  JUPEB: 'JUPEB',
  NCE: 'NCE',
  PRE_DEGREE: 'Pre-Degree',
};

/** A short label for small places: chips, pills, the question header. */
export const EXAM_SHORT: Record<ApplicantExam, string> = {
  JAMB: 'UTME',
  WAEC: 'WAEC',
  NECO: 'NECO',
  POST_UTME: 'Post-UTME',
  IJMB: 'IJMB',
  JUPEB: 'JUPEB',
  NCE: 'NCE',
  PRE_DEGREE: 'Pre-Degree',
};

export const APPLICANT_EXAMS = Object.keys(EXAM_LABEL) as ApplicantExam[];

export function isApplicantExam(value: unknown): value is ApplicantExam {
  return typeof value === 'string' && (APPLICANT_EXAMS as string[]).includes(value);
}

/** True for the exams ALOC has past questions for. */
export function isAlocBacked(exam: ApplicantExam) {
  return !!ALOC_EXAM_OF[exam];
}
