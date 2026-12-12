/**
 * Saved stores for the workspace tools: thesis drafts, concept notes, promotion records, course
 * outlines, exam papers, supervisees and checklists. Each lives on the phone under its own key
 * (`examvault:workspace:<name>:v1`) as JSON, so the tools work offline and survive restarts.
 *
 * Writes are debounced, and nothing is written before the saved copy has been read, so an edit
 * made in the first moments after opening a screen can't wipe what was saved before.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

export type Update<T> = T | ((previous: T) => T);

export type SavedStore<T> = {
  key: string;
  get(): T;
  isLoaded(): boolean;
  load(): Promise<T>;
  set(next: Update<T>): void;
  subscribe(listener: () => void): () => void;
};

const WRITE_DELAY_MS = 400;

/**
 * A store saved under `name`. `read` checks what was saved (an older or damaged copy) and returns
 * null to fall back to `initial`.
 */
export function savedStore<T>(name: string, initial: T, read: (raw: unknown) => T | null = (raw) => raw as T): SavedStore<T> {
  const key = `examvault:workspace:${name}:v1`;
  let value = initial;
  let loaded = false;
  let edited = false;
  let loading: Promise<T> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());

  const write = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      AsyncStorage.setItem(key, JSON.stringify(value)).catch(() => {});
    }, WRITE_DELAY_MS);
  };

  const store: SavedStore<T> = {
    key,
    get: () => value,
    isLoaded: () => loaded,
    load() {
      loading ??= AsyncStorage.getItem(key)
        .then((raw) => {
          // An edit made while loading wins; it is saved once loading is done.
          if (raw && !edited) {
            try {
              const saved = read(JSON.parse(raw));
              if (saved !== null) value = saved;
            } catch {
              // A damaged copy: start again from `initial`.
            }
          }
        })
        .catch(() => {})
        .then(() => {
          loaded = true;
          if (edited) write();
          emit();
          return value;
        });
      return loading;
    },
    set(next) {
      value = typeof next === 'function' ? (next as (previous: T) => T)(value) : next;
      edited = true;
      emit();
      if (loaded) write();
      else void store.load();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return store;
}

/** The store's value, a setter, and whether the saved copy has been read yet. */
export function useSaved<T>(store: SavedStore<T>): [T, (next: Update<T>) => void, boolean] {
  useEffect(() => {
    void store.load();
  }, [store]);
  const value = useSyncExternalStore(store.subscribe, store.get, store.get);
  const loaded = useSyncExternalStore(store.subscribe, store.isLoaded, store.isLoaded);
  return [value, store.set, loaded];
}

/** A short id for items in a saved list. */
export function itemId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}
