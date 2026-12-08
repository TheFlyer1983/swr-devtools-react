import { useEffect } from 'react';
import { useSWRConfig } from 'swr';
import { registerCache } from './caches.ts';

export interface SWRDevtoolsCacheProps {
  /** What the panel's cache switcher calls this cache. */
  name: string;
}

/**
 * Lets the devtools show the cache of the nearest `<SWRConfig>`, for apps
 * with more than one `<SWRConfig provider>`. Place it inside that
 * `<SWRConfig>`; it renders nothing. The panel lists the cache in a switcher
 * for as long as this is mounted.
 *
 * The devtools always show their own nearest cache, so it only needs adding
 * for the others, or to name that one.
 */
export function SWRDevtoolsCache({ name }: SWRDevtoolsCacheProps): null {
  const { cache, mutate, unload } = useSWRConfig();
  useEffect(() => registerCache(name, { cache, mutate, unload }), [name, cache, mutate, unload]);
  return null;
}
