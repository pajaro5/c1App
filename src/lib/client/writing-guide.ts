import type { ScaffoldingLevel } from '$lib/shared/writing-scaffolding';

/**
 * H-315 · guía de escritura y andamiaje que consume la UI (plan y creative).
 * El contenido es fijo de `content/writing/guides.yaml` + `genres.yaml`; nunca
 * lo genera la IA para el texto del estudiante.
 */
export interface WritingGuideParagraph {
  function: string;
  guide: string;
  /** Inicio fijo permitido por el nivel; null si no se muestra. */
  starter: string | null;
}

export interface WritingGuideExampleParagraph {
  function: string;
  text: string;
}

export interface WritingGuideTemplate {
  id: string;
  label: string;
  task: string;
  example: WritingGuideExampleParagraph[];
  paragraphs: WritingGuideParagraph[];
}

export interface WritingGuideView {
  genre: string;
  what: string;
  reader: string;
  purpose: string;
  level: ScaffoldingLevel;
  templates: WritingGuideTemplate[];
}

type Rec = Record<string, unknown>;
function rec(value: unknown): Rec | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Rec)
    : null;
}
function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function normalizeWritingGuide(raw: unknown): WritingGuideView | null {
  const obj = rec(raw);
  if (!obj) return null;
  const levelRaw = str(obj.level);
  const level: ScaffoldingLevel =
    levelRaw === 'partial' || levelRaw === 'none' ? levelRaw : 'full';
  return {
    genre: str(obj.genre),
    what: str(obj.what),
    reader: str(obj.reader),
    purpose: str(obj.purpose),
    level,
    templates: arr(obj.templates)
      .map((entry) => {
        const tpl = rec(entry);
        if (!tpl) return null;
        const id = str(tpl.id);
        if (!id) return null;
        return {
          id,
          label: str(tpl.label),
          task: str(tpl.task),
          example: arr(tpl.example)
            .map((ex) => {
              const item = rec(ex);
              if (!item) return null;
              return { function: str(item.function), text: str(item.text) };
            })
            .filter((item): item is WritingGuideExampleParagraph => item !== null),
          paragraphs: arr(tpl.paragraphs)
            .map((para) => {
              const item = rec(para);
              if (!item) return null;
              return {
                function: str(item.function),
                guide: str(item.guide),
                starter: str(item.starter) || null
              };
            })
            .filter((item): item is WritingGuideParagraph => item !== null)
        };
      })
      .filter((item): item is WritingGuideTemplate => item !== null)
  };
}
