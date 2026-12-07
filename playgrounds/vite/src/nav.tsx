/** Links between the standalone page and the TanStack Devtools page. */
export function Nav({ current }: { current: 'standalone' | 'tanstack' }) {
  // Plain links: each page is its own entry, so moving between them is a full page load.
  return (
    <p>
      {current === 'standalone' ? <strong>Standalone</strong> : <a href="/">Standalone</a>}
      {' · '}
      {current === 'tanstack' ? (
        <strong>TanStack Devtools</strong>
      ) : (
        <a href="/tanstack.html">TanStack Devtools</a>
      )}
    </p>
  );
}
