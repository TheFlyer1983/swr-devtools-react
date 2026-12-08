import useSWR, { SWRConfig } from 'swr';
import { SWRDevtoolsCache } from 'swr-devtools-react';
import type { User } from '../fixtures/index.ts';
import { Card } from './Card.tsx';

/**
 * Its own `<SWRConfig provider>`, so its key lives in a second cache. The
 * devtools list it in their cache switcher while it's mounted.
 */
export function SeparateCacheScenario() {
  return (
    <SWRConfig value={{ provider: () => new Map() }}>
      <SWRDevtoolsCache name="Separate cache" />
      <SeparateCacheUser />
    </SWRConfig>
  );
}

function SeparateCacheUser() {
  // The same key as "Fast success", in a different cache.
  const { data, error, isLoading, isValidating, mutate } = useSWR<User>('/api/users/1');
  return (
    <Card
      title="Separate cache"
      swrKey="'/api/users/1'"
      isLoading={isLoading}
      isValidating={isValidating}
      error={error}
      actions={<button onClick={() => mutate()}>Revalidate</button>}
    >
      {data ? (
        <p>{data.name}, in its own cache. Pick “Separate cache” in the devtools to see it.</p>
      ) : null}
    </Card>
  );
}
