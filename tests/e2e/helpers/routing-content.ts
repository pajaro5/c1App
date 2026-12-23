import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

/**
 * Lectura en runtime del banco de enrutamiento C-01
 * (`content/placement/routing-stage1.yaml`) para los e2e de H-107.
 *
 * Los tests no copian enunciados, opciones ni respuestas aceptadas: leen el
 * YAML en cada ejecución y resuelven el ítem por el `itemId` que la pantalla
 * expone en el formulario (sin claves en el DOM).
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ROUTING = path.join(REPO_ROOT, 'content', 'placement', 'routing-stage1.yaml');

export interface RoutingItem {
  id: string;
  part: number;
  subskill: string;
  prompt: string;
  passage?: string;
  options?: string[];
  answer?: number;
  answer_text?: string[];
  status: string;
}

export interface RoutingBank {
  routing_threshold: number;
  part4_instructions?: string;
  items: RoutingItem[];
}

export function loadRoutingBank(): RoutingBank {
  return YAML.parse(fs.readFileSync(ROUTING, 'utf8')) as RoutingBank;
}
