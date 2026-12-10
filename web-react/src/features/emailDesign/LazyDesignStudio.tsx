import { lazy, Suspense } from 'react';
import { Loading } from '@/components/ui/Notice';
import type { DesignStudioProps } from '@/features/admin/designStudio/DesignStudio';

// The canvas editor is big (it carries the drawing library), so it is fetched only when somebody chooses to draw an email, never for
// a person who writes text. This is the one place outside the page tables that loads a module lazily (rules.test.ts names it).
const Studio = lazy(() => import('@/features/admin/designStudio/DesignStudio').then((module) => ({ default: module.DesignStudio })));

/** The canvas editor, loaded on first use. Takes the same properties as `DesignStudio`. */
export function LazyDesignStudio(props: DesignStudioProps) {
  return (
    <Suspense fallback={<Loading text="Loading the canvas…" />}>
      <Studio {...props} />
    </Suspense>
  );
}
