/**
 * Allergen and diet flags (NUT-7, T12). Foods carry `allergens` (the 14 EU allergens, German
 * keys) and `diet_flags` (vegan, vegetarisch, glutenfrei, laktosefrei, bio) from Open Food Facts
 * or the user. The profile's `diet_prefs` holds diet preferences and allergens to avoid; a
 * conflict is only reported when the food's data proves it (unknown ≠ conflict).
 */

/** The 14 EU allergens (keys as mapped from OFF in server/pb_hooks/lib/off.js). */
export const ALLERGEN_KEYS = [
  'gluten',
  'krebstiere',
  'eier',
  'fisch',
  'erdnuesse',
  'soja',
  'milch',
  'schalenfruechte',
  'sellerie',
  'senf',
  'sesam',
  'sulfite',
  'lupinen',
  'weichtiere',
] as const;
export type AllergenKey = (typeof ALLERGEN_KEYS)[number];

/** Diet flags a food can carry. */
export const DIET_FLAG_KEYS = ['vegan', 'vegetarisch', 'glutenfrei', 'laktosefrei', 'bio'] as const;
export type DietFlagKey = (typeof DIET_FLAG_KEYS)[number];

/** Diet preferences a user can choose (a subset of the flags; "bio" is no restriction). */
export const DIET_PREFERENCE_KEYS = ['vegan', 'vegetarisch', 'glutenfrei', 'laktosefrei'] as const;
export type DietPreferenceKey = (typeof DIET_PREFERENCE_KEYS)[number];

/** Allergens that make a food incompatible with a diet preference (unless flagged otherwise). */
export const DIET_EXCLUDED_ALLERGENS: Record<DietPreferenceKey, readonly AllergenKey[]> = {
  vegan: ['milch', 'eier', 'fisch', 'krebstiere', 'weichtiere'],
  vegetarisch: ['fisch', 'krebstiere', 'weichtiere'],
  glutenfrei: ['gluten'],
  laktosefrei: ['milch'],
};

/** Flags that prove a food fits a preference (vegan food is also vegetarian). */
const PROVING_FLAGS: Record<DietPreferenceKey, readonly string[]> = {
  vegan: ['vegan'],
  vegetarisch: ['vegetarisch', 'vegan'],
  glutenfrei: ['glutenfrei'],
  laktosefrei: ['laktosefrei', 'vegan'],
};

export function isAllergenKey(value: string): value is AllergenKey {
  return (ALLERGEN_KEYS as readonly string[]).includes(value);
}

export function isDietPreferenceKey(value: string): value is DietPreferenceKey {
  return (DIET_PREFERENCE_KEYS as readonly string[]).includes(value);
}

export type FlaggedFood = {
  allergens?: readonly string[] | null;
  diet_flags?: readonly string[] | null;
};

export type FlagConflict =
  | { kind: 'diet'; pref: DietPreferenceKey; allergens: AllergenKey[] }
  | { kind: 'allergen'; allergen: AllergenKey };

/** Keeps only known preference/allergen keys, without duplicates, in a stable order. */
export function normalizeDietPrefs(prefs: readonly string[] | null | undefined): string[] {
  const set = new Set(prefs ?? []);
  return [
    ...DIET_PREFERENCE_KEYS.filter((k) => set.has(k)),
    ...ALLERGEN_KEYS.filter((k) => set.has(k)),
  ];
}

/**
 * Conflicts between a food and the user's preferences: a diet preference conflicts when the food
 * contains an excluded allergen and no flag proves it fits; an avoided allergen conflicts when
 * the food lists it.
 */
export function flagConflicts(
  food: FlaggedFood,
  prefs: readonly string[] | null | undefined,
): FlagConflict[] {
  const allergens = new Set(food.allergens ?? []);
  const flags = new Set(food.diet_flags ?? []);
  const conflicts: FlagConflict[] = [];
  for (const pref of normalizeDietPrefs(prefs)) {
    if (isDietPreferenceKey(pref)) {
      if (PROVING_FLAGS[pref].some((f) => flags.has(f))) continue;
      const hits = DIET_EXCLUDED_ALLERGENS[pref].filter((a) => allergens.has(a));
      if (hits.length > 0) conflicts.push({ kind: 'diet', pref, allergens: hits });
    } else if (isAllergenKey(pref) && allergens.has(pref)) {
      conflicts.push({ kind: 'allergen', allergen: pref });
    }
  }
  return conflicts;
}

/** Known allergens and diet flags of a food, in display order. */
export function foodFlags(food: FlaggedFood): { allergens: AllergenKey[]; diet: DietFlagKey[] } {
  const allergens = new Set(food.allergens ?? []);
  const flags = new Set(food.diet_flags ?? []);
  return {
    allergens: ALLERGEN_KEYS.filter((k) => allergens.has(k)),
    diet: DIET_FLAG_KEYS.filter((k) => flags.has(k)),
  };
}

/** Known flag keys of a list in display order; null when nothing is left (null = unknown). */
export function normalizeFoodFlagList(
  values: readonly string[] | null | undefined,
  keys: readonly string[],
): string[] | null {
  const set = new Set(values ?? []);
  const list = keys.filter((k) => set.has(k));
  return list.length > 0 ? list : null;
}

/** Cleans allergens/diet flags entered by the user (custom foods, label prefill). */
export function normalizeFoodFlags(food: FlaggedFood): {
  allergens: string[] | null;
  diet_flags: string[] | null;
} {
  return {
    allergens: normalizeFoodFlagList(food.allergens, ALLERGEN_KEYS),
    diet_flags: normalizeFoodFlagList(food.diet_flags, DIET_FLAG_KEYS),
  };
}
