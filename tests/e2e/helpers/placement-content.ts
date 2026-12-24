import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

/**
 * Lectura en runtime del banco de la evaluación inicial (C-01) para los e2e.
 * Los tests NO copian palabras, ítems, opciones ni claves: los leen de
 * `content/placement/*.yaml` en cada ejecución.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PLACEMENT = path.join(REPO_ROOT, 'content', 'placement');

export interface SelfAssessmentDescriptor {
  id: string;
  skill: string;
  level: string;
  text: string;
}

interface SelfAssessmentFile {
  descriptors: SelfAssessmentDescriptor[];
}

export function loadSelfAssessmentDescriptors(): SelfAssessmentDescriptor[] {
  const parsed = YAML.parse(
    fs.readFileSync(path.join(PLACEMENT, 'self-assessment.yaml'), 'utf8'),
  ) as SelfAssessmentFile;
  return parsed.descriptors;
}

export interface VocabBank {
  bands: Array<{ id: string; size: number; words: string[] }>;
  pseudowords: string[];
}

interface VocabFile {
  bands: Array<{ id: string; size: number; words: string[] }>;
  pseudowords: string[];
}

export function loadVocabBank(): VocabBank {
  const parsed = YAML.parse(
    fs.readFileSync(path.join(PLACEMENT, 'vocab-yes-no.yaml'), 'utf8'),
  ) as VocabFile;
  return { bands: parsed.bands, pseudowords: parsed.pseudowords };
}

export interface PhaveItem {
  id: string;
  verb: string;
  /** #192: forma completa a mostrar (3 palabras) cuando la frase la usa; si falta, se muestra `verb`. */
  display_verb?: string;
  sense: number;
  rank: number;
  band: number;
  context: string;
  options: string[];
  answer: number;
}

interface PhaveFile {
  items: PhaveItem[];
}

export function loadPhaveBank(): PhaveItem[] {
  const parsed = YAML.parse(
    fs.readFileSync(path.join(PLACEMENT, 'phave-recognition.yaml'), 'utf8'),
  ) as PhaveFile;
  return parsed.items;
}
