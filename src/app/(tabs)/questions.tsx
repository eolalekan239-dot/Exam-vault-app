import { AdmissionHub } from '@/components/workspace/admission-hub';
import { FacultyHub } from '@/components/workspace/faculty-hub';
import { ResearchHub } from '@/components/workspace/research-hub';
import { PastQuestions } from '@/components/past-questions';
import { useWorkspace } from '@/hooks/use-workspace';

/**
 * The second tab is the workspace's hub: the Admission Hub for applicants, the Research Hub for
 * postgraduates and the Faculty Hub for lecturers. Undergraduates (and anyone who hasn't picked a
 * workspace) get SchoolVault's past questions.
 */
export default function SecondTab() {
  const { workspace } = useWorkspace();
  if (workspace === 'applicant') return <AdmissionHub tab />;
  if (workspace === 'postgraduate') return <ResearchHub tab />;
  if (workspace === 'lecturer') return <FacultyHub tab />;
  return <PastQuestions tab />;
}

