import { useEffect, useState } from 'react';

import { loadAllQuestions } from '@/services/questionBank';
import { useStore } from '@/store/app-store';
import type { PackMeta } from '@/store/types';
import { bankItems, countBySubject, type BankItem } from '@/utils/cbtSession';

/**
 * Every question on the phone: the starter pack and the packs the student added. Loaded from
 * the phone's storage, so it works offline; loaded again when a pack is added or removed.
 */
export function useQuestionBank() {
  const { data } = useStore();
  const [loaded, setLoaded] = useState<{ packs: PackMeta[]; items: BankItem[] } | null>(null);

  useEffect(() => {
    let current = true;
    const packs = data.packs;
    loadAllQuestions(packs).then((list) => {
      if (current) setLoaded({ packs, items: bankItems(list) });
    });
    return () => {
      current = false;
    };
  }, [data.packs]);

  // While a changed pack list loads, the questions loaded before stay on screen.
  const items = loaded?.items ?? [];
  return { items, counts: countBySubject(items), loading: !loaded, updating: !!loaded && loaded.packs !== data.packs };
}
