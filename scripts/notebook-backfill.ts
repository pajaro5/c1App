/** H-811 · `pnpm notebook:backfill`: backfill idempotente, sin LLM; solo conteos. */
import 'dotenv/config';
import { backfillNotebook, closeNotebookPool } from '../src/lib/server/notebook';

async function main(): Promise<void> {
	const summary = await backfillNotebook();
	// Nunca se imprimen recomendaciones, citas ni textos: solo conteos.
	process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

main()
	.catch((caught) => {
		process.stderr.write(`notebook:backfill failed: ${caught instanceof Error ? caught.message : 'unknown'}\n`);
		process.exitCode = 1;
	})
	.finally(async () => {
		await closeNotebookPool().catch(() => undefined);
	});
