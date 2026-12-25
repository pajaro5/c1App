/**
 * #233 · Tono de color por destreza (design-system v0.3 §2.1).
 * Cada destreza tiene siempre el mismo color; los nombres de destreza se
 * escriben siempre junto al color (el color nunca es la única señal).
 * Devuelve la clase `tone-*` que define `--skill-accent`, `--skill-accent-strong`,
 * `--skill-soft` y `--skill-on` en `src/app.css`.
 */
export type SkillTone = 'reading' | 'uoe' | 'writing' | 'listening' | 'speaking';

export function skillTone(skill: string | null | undefined): SkillTone | null {
  switch (skill) {
    case 'reading':
      return 'reading';
    case 'use_of_english':
    case 'uoe':
      return 'uoe';
    case 'writing':
      return 'writing';
    case 'listening':
      return 'listening';
    case 'speaking':
      return 'speaking';
    default:
      return null;
  }
}

/** Clase de tono para un `skill` del dominio (`''` si no se conoce). */
export function skillToneClass(skill: string | null | undefined): string {
  const tone = skillTone(skill);
  return tone ? `tone-${tone}` : '';
}
