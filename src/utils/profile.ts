/** Level choices for each kind of school, as students say them. */
export function levelOptions(track: string | undefined): string[] {
  if (track === 'university') return ['100', '200', '300', '400', '500', '600'];
  if (track === 'polytechnic') return ['ND I', 'ND II', 'HND I', 'HND II'];
  if (track === 'college-of-education') return ['NCE I', 'NCE II', 'NCE III'];
  return [];
}

/** "200" → "200 Level"; "ND II" stays as it is. */
export function levelText(level: string | undefined) {
  if (!level) return '';
  return /^\d+$/.test(level) ? `${level} Level` : level;
}

const RELATIONSHIP_LABEL: Record<string, string> = {
  single: 'Single',
  in_relationship: 'In a relationship',
  prefer_not_to_say: 'Prefer not to say',
};

/** "single" → "Single"; blank, or anything unknown, → ''. */
export function relationshipLabel(status: string | null | undefined) {
  return (status && RELATIONSHIP_LABEL[status]) || '';
}

/**
 * What other students see on a profile: Single or In a relationship. Prefer not to say and a
 * blank status show nothing.
 */
export function publicRelationshipLabel(status: string | null | undefined) {
  return status === 'single' || status === 'in_relationship' ? RELATIONSHIP_LABEL[status]! : '';
}
