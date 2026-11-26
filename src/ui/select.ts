/**
 * Fills the tuning dropdown, grouped by category, and remembers the choice.
 */

import { CATEGORY_LABELS, groupByCategory, type ResolvedTuning } from '../tuner/catalog';

export const STORAGE_KEY = 'guitar-tuner:tuning';
export const DEFAULT_TUNING_ID = 'standard';

export function buildTuningSelect(
  select: HTMLSelectElement,
  catalog: ResolvedTuning[],
): void {
  select.replaceChildren();

  for (const [category, tunings] of groupByCategory(catalog)) {
    const group = document.createElement('optgroup');
    group.label = CATEGORY_LABELS[category] ?? category;
    for (const tuning of tunings) {
      const option = document.createElement('option');
      option.value = tuning.id;
      option.textContent = tuning.name;
      group.append(option);
    }
    select.append(group);
  }
}

export function restoreTuningId(catalog: ResolvedTuning[], storage: Storage | null): string {
  let stored: string | null = null;
  try {
    stored = storage?.getItem(STORAGE_KEY) ?? null;
  } catch {
    stored = null;
  }
  if (stored && catalog.some((tuning) => tuning.id === stored)) return stored;
  return catalog.some((tuning) => tuning.id === DEFAULT_TUNING_ID)
    ? DEFAULT_TUNING_ID
    : catalog[0]?.id ?? '';
}

export function rememberTuningId(storage: Storage | null, id: string): void {
  try {
    storage?.setItem(STORAGE_KEY, id);
  } catch {
    // Private mode or a full quota: the choice simply is not remembered.
  }
}
