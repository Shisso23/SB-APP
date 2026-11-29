import { useEffect, useRef, useState } from 'react';

export type Resource<T> =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: T };

export default function useOfficialResource<T>(request: () => Promise<{ data: T }>, enabled: boolean, key = 0) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: number; resource: Resource<T> }>();
  const cache = useRef(new Map<number, T>());
  const inFlight = useRef(new Map<number, Promise<T>>());

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const cached = cache.current.get(key);
    if (cached !== undefined) {
      setResult({ key, resource: { status: 'ready', data: cached } });
      return;
    }
    setResult({ key, resource: { status: 'loading' } });
    let pending = inFlight.current.get(key);
    if (!pending) {
      pending = request().then(({ data }) => {
        // Keep a few recently loaded pages while browsing across tabs.
        if (cache.current.size >= 5) {
          const oldest = cache.current.keys().next();
          if (!oldest.done) cache.current.delete(oldest.value);
        }
        cache.current.set(key, data);
        return data;
      }).finally(() => { inFlight.current.delete(key); });
      inFlight.current.set(key, pending);
    }
    void pending.then(
      data => { if (active) setResult({ key, resource: { status: 'ready', data } }); },
      () => { if (active) setResult({ key, resource: { status: 'error' } }); },
    );
    return () => { active = false; };
  }, [attempt, enabled, key, request]);

  const resource: Resource<T> = result?.key === key ? result.resource : { status: 'loading' };
  return { resource, retry: () => setAttempt(value => value + 1) };
}
