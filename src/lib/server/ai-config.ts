/**
 * H-410 · Arranque: con `AI_MODE=real` y una variable del proveedor ausente la
 * app **no arranca** (llm.md §6). `hooks.server.ts` llama a `assertAiConfig()`
 * al cargarse; el CLI `pnpm calibrate` valida por su cuenta y sale con 2.
 */
import 'dotenv/config';
import { AiConfigError, loadAiConfig, type AiConfig } from './modules/ai/domain/config';

export function assertAiConfig(
	env: Record<string, string | undefined> = process.env
): AiConfig {
	return loadAiConfig(env);
}

export { AiConfigError };
