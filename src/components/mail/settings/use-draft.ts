"use client";

import { useState } from "react";

/** A form's values beside the saved ones: `commit` after saving, `reset` to give up. */
export function useDraft<T extends object>(initial: T) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  return {
    draft,
    dirty: JSON.stringify(draft) !== JSON.stringify(saved),
    patch: (p: Partial<T>) => setDraft((d) => ({ ...d, ...p })),
    reset: () => setDraft(saved),
    commit: () => setSaved(draft),
  };
}
