import { useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';

const listeners = new Set<() => void>();
const emit = () => listeners.forEach(f => f());
window.addEventListener('popstate', emit);

export function go(path: string) {
  history.pushState(null, '', path);
  emit();
  scrollTo(0, 0);
}

export const usePath = () =>
  useSyncExternalStore(f => { listeners.add(f); return () => listeners.delete(f); }, () => location.pathname);

export function Link({ to, children, className, current }: { to: string; children: ReactNode; className?: string; current?: boolean }) {
  return (
    <a href={to} className={className} aria-current={current ? 'page' : undefined}
      onClick={(e: MouseEvent) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) { e.preventDefault(); go(to); } }}>
      {children}
    </a>
  );
}
