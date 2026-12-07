import { useEffect, useState } from 'react';

import type { Institution } from '@/data/institutions';
import { readNewsCache, syncNews, type NewsCache, type NewsResult } from '@/services/newsSync';

type Loaded = { schoolId: string; cache: NewsCache | null; error?: NewsResult['error']; syncing: boolean };

/**
 * The school's news: what's saved on the phone straight away, then whatever is new on the
 * school's website. `refresh` checks again now (pull to refresh).
 */
export function useSchoolNews(school: Institution | undefined) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!school) return;
    let current = true;
    readNewsCache(school.id).then((cache) => {
      if (!current) return;
      setLoaded({ schoolId: school.id, cache, syncing: true });
      syncNews(school).then((result) => {
        if (current) setLoaded({ schoolId: school.id, cache: result.cache, error: result.error, syncing: false });
      });
    });
    return () => {
      current = false;
    };
  }, [school]);

  const refresh = async () => {
    if (!school) return;
    setRefreshing(true);
    const result = await syncNews(school, { force: true });
    setLoaded({ schoolId: school.id, cache: result.cache, error: result.error, syncing: false });
    setRefreshing(false);
  };

  const mine = school && loaded?.schoolId === school.id ? loaded : null;
  return {
    cache: mine?.cache ?? null,
    error: mine?.error,
    /** True until the first check for this school has finished. */
    loading: !!school && (!mine || mine.syncing),
    refreshing,
    refresh,
  };
}
