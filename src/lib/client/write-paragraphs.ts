/**
 * 56 · editor de Write por párrafos (cambio 3).
 *
 * Los párrafos salen del plan guardado (`plan.structureId`) o de la plantilla
 * por defecto del género si el plan se saltó. El texto sigue siendo un único
 * `drafts.text`: se serializa como bloques separados por línea en blanco.
 * Cada párrafo añadido copia la función/guía/starter del último párrafo de
 * cuerpo del género/plan; si no hay cuerpo, `Extra paragraph` sin guía.
 */
import type { CreativeView } from './creative';
import type { WritingGuideParagraph, WritingGuideTemplate } from './writing-guide';

export const WRITE_MAX_PARAGRAPHS = 6;
export const WRITE_MIN_PARAGRAPHS = 1;
export const WRITE_EXTRA_FUNCTION = 'Extra paragraph';

export interface WriteParagraph extends WritingGuideParagraph {
  text: string;
}

export interface WriteTemplateInfo {
  id: string;
  label: string;
  paragraphs: WritingGuideParagraph[];
  extra: WritingGuideParagraph;
}

export function normalizeBlock(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .replace(/^\n+|\n+$/g, '')
    .trim();
}

/** Un solo borrador: bloques separados por línea en blanco (`\n\n`). */
export function splitDraftText(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n');
  if (normalized.trim().length === 0) return [];
  return normalized.split('\n\n').map((block) => normalizeBlock(block));
}

export function serializeParagraphs(paragraphs: ReadonlyArray<{ text: string }>): string {
  return paragraphs.map((paragraph) => normalizeBlock(paragraph.text)).join('\n\n');
}

export function paragraphFunctions(paragraphs: ReadonlyArray<{ function: string }>): string[] {
  return paragraphs.map((paragraph) => paragraph.function);
}

function lastBody(paragraphs: WritingGuideParagraph[]): WritingGuideParagraph | null {
  // Último párrafo que no sea introducción/apertura ni cierre/conclusión.
  for (let index = paragraphs.length - 2; index >= 1; index -= 1) {
    return paragraphs[index];
  }
  return null;
}

export function activeTemplate(view: Pick<CreativeView, 'scaffolding' | 'plan' | 'planSkipped'>): WriteTemplateInfo | null {
  const templates: WritingGuideTemplate[] = view.scaffolding?.templates ?? [];
  const planId = view.plan?.structureId ?? '';
  const chosen = planId ? templates.find((template) => template.id === planId) : undefined;
  // Plan saltado (o sin plan): plantilla por defecto del género (la primera).
  const base = chosen ?? templates[0];
  if (!base || base.paragraphs.length === 0) return null;
  const body = lastBody(base.paragraphs);
  return {
    id: base.id,
    label: base.label,
    paragraphs: base.paragraphs,
    extra: body
      ? { function: body.function, guide: body.guide, starter: body.starter }
      : { function: WRITE_EXTRA_FUNCTION, guide: '', starter: null }
  };
}

function fallbackTemplate(): WriteTemplateInfo {
  return {
    id: '',
    label: '',
    paragraphs: [{ function: 'paragraph', guide: '', starter: null }],
    extra: { function: WRITE_EXTRA_FUNCTION, guide: '', starter: null }
  };
}

function resolveFunction(template: WriteTemplateInfo, fn: string): WritingGuideParagraph {
  return (
    template.paragraphs.find((paragraph) => paragraph.function === fn) ??
    (fn === template.extra.function ? template.extra : null) ?? {
      function: fn,
      guide: '',
      starter: null
    }
  );
}

/**
 * Construye los párrafos iniciales: draft existente (o vacío) + layout local
 * validado. Si el layout no encaja con los bloques del borrador, se cae al
 * fallback por bloques/plantilla sin perder texto.
 */
export function buildParagraphs(
  view: Pick<CreativeView, 'scaffolding' | 'plan' | 'planSkipped' | 'draft'>,
  storedFunctions?: readonly string[] | null
): WriteParagraph[] {
  const template = activeTemplate(view) ?? fallbackTemplate();
  const allowed = new Set([
    ...template.paragraphs.map((paragraph) => paragraph.function),
    template.extra.function,
    WRITE_EXTRA_FUNCTION
  ]);
  const blocks = splitDraftText(view.draft.text);
  let functions: string[] | null = null;
  if (
    Array.isArray(storedFunctions) &&
    storedFunctions.length >= WRITE_MIN_PARAGRAPHS &&
    storedFunctions.length <= WRITE_MAX_PARAGRAPHS &&
    storedFunctions.every((fn) => typeof fn === 'string' && allowed.has(fn))
  ) {
    if (blocks.length === 0 || blocks.length === storedFunctions.length) {
      functions = storedFunctions;
    }
  }
  if (!functions) {
    if (blocks.length === 0) {
      functions = template.paragraphs.map((paragraph) => paragraph.function);
    } else {
      let texts = blocks;
      if (texts.length > WRITE_MAX_PARAGRAPHS) {
        texts = [
          ...texts.slice(0, WRITE_MAX_PARAGRAPHS - 1),
          texts.slice(WRITE_MAX_PARAGRAPHS - 1).join('\n\n')
        ];
      }
      functions = texts.map((_, index) =>
        index < template.paragraphs.length
          ? template.paragraphs[index].function
          : template.extra.function
      );
    }
  }
  const texts = blocks.length > 0 ? blocks : functions.map(() => '');
  return functions.map((fn, index) => ({
    ...resolveFunction(template, fn),
    text: (texts.length > functions.length ? texts.slice(0, functions.length - 1).concat(texts.slice(functions.length - 1).join('\n\n')) : texts)[index] ?? ''
  }));
}

export function extraParagraphFor(
  view: Pick<CreativeView, 'scaffolding' | 'plan' | 'planSkipped'>
): WritingGuideParagraph {
  return activeTemplate(view)?.extra ?? { function: WRITE_EXTRA_FUNCTION, guide: '', starter: null };
}

/** `Insert starter`: solo el inicio; no pisa ni duplica si ya está al principio. */
export function insertStarterText(text: string, starter: string | null | undefined): string {
  const prefix = (starter ?? '').trim();
  if (!prefix) return text;
  const current = text.replace(/^\s+/, '');
  if (current.toLowerCase().startsWith(prefix.toLowerCase())) return text;
  if (current.length === 0) return prefix;
  return `${prefix} ${current}`;
}

/** Clave de layout: tarea + estructura/género; nunca guarda texto. */
export function layoutStorageKey(view: Pick<CreativeView, 'weekStart' | 'genre' | 'plan' | 'planSkipped' | 'task'>): string {
  const structure = view.plan?.structureId ?? (view.planSkipped ? 'skipped' : 'default');
  return `c1.write.layout.${view.weekStart}.${view.genre}.${structure}.${view.task?.generatedAt ?? ''}`;
}

export function parseStoredFunctions(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    if (
      parsed.length < WRITE_MIN_PARAGRAPHS ||
      parsed.length > WRITE_MAX_PARAGRAPHS ||
      !parsed.every((entry) => typeof entry === 'string' && entry.trim().length > 0)
    ) {
      return null;
    }
    return parsed.map((entry) => (entry as string).trim());
  } catch {
    return null;
  }
}
