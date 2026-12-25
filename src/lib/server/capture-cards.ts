/**
 * H-304 · Composition root de la ficha de primer encuentro de una captura
 * (app root; `primer-encuentro.md` §6, contrato `docs/h304-capture-card`).
 *
 * Responsabilidades:
 * - Gateway para planning (`getCaptureCardsGateway`): ficha compartida o
 *   mínima para el dueño, sin LLM en la carga; la carga solo encola el job
 *   `capture-card` de forma idempotente (on-demand). `reported` → mínima;
 *   sin consentimiento `llm_transfer` → mínima aunque exista ficha.
 * - Encolado pg-boss (`enqueueCaptureCardJob`): un job estable por `senseId`
 *   (`capture-card:<senseId>`), sin frase/título/learner en el payload; si el
 *   job ya existe (pendiente, completado o fallido) no se reencola.
 * - La generación (LLM + validador + 2 intentos) vive en
 *   `capture-cards-worker.ts`; el worker `capture-card` la ejecuta. Aquí nunca
 *   se llama al LLM.
 *
 * La frase del libro (`bookSentence`/`exampleContext`) solo se devuelve al
 * dueño desde su propia captura; no se guarda en la ficha compartida ni viaja
 * al LLM, al job ni a logs. `report` delega en content (`encounter_cards`);
 * la auditoría la escribe la ruta de auth.
 */
import { createHash } from 'node:crypto';
import { PgBoss } from 'pg-boss';
import { getContent } from './content';
import { getLlmTransferGuard } from './consents';
import { loadAiConfig } from './modules/ai/domain/config';
import type { CaptureCardView } from './ports/content';
import type {
	PlanningCaptureCard,
	PlanningCaptureCardsGateway
} from './ports/planning';

export const CAPTURE_CARD_QUEUE = 'capture-card';
export const CAPTURE_CARD_SCAN_QUEUE = 'capture-card-scan';
/** Cron del scan worker-first (además del trigger on-demand y del arranque). */
export const CAPTURE_CARD_SCAN_CRON = '*/10 * * * *';
export const CAPTURE_CARD_JOB_EXPIRE_SECONDS = 180;

type CaptureForOwner = {
	id: string;
	senseId: string | null;
	learnerItemId: string | null;
	selection: string;
	sentence: string | null;
};

/** Id estable del job por sense (UUID determinista; sin datos del learner). */
export function captureCardJobId(senseId: string): string {
	const hex = createHash('sha256').update(`capture-card:${senseId}`).digest('hex');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** ¿Hay un LLM utilizable? fake (AI_MODE=fake) o DeepSeek real configurado. */
export function captureCardLlmAvailable(): boolean {
	try {
		const config = loadAiConfig();
		if (config.mode === 'fake') return true;
		return config.provider === 'deepseek' && Boolean(config.apiKey) && Boolean(config.baseUrl);
	} catch {
		return false;
	}
}

/**
 * Encola el job `capture-card` para una acepción runtime. Idempotente por
 * `senseId` con id estable: si ya existe un job (cualquier estado), no se
 * reencola. Nunca llama al LLM. Un fallo de pg-boss no rompe la carga.
 */
export async function enqueueCaptureCardJob(
	senseId: string
): Promise<'enqueued' | 'exists' | 'skipped'> {
	const databaseUrl = process.env.DATABASE_URL?.trim();
	if (!databaseUrl) return 'skipped';
	const boss = new PgBoss({
		connectionString: databaseUrl,
		schema: 'pgboss',
		supervise: false,
		schedule: false
	});
	try {
		await boss.start();
		await boss.createQueue(CAPTURE_CARD_QUEUE, {
			retryLimit: 0,
			expireInSeconds: CAPTURE_CARD_JOB_EXPIRE_SECONDS
		});
		const id = captureCardJobId(senseId);
		const existing = await boss.getJobById(CAPTURE_CARD_QUEUE, id);
		if (existing) return 'exists';
		await boss.send(
			CAPTURE_CARD_QUEUE,
			{ senseId },
			{
				id,
				retryLimit: 0,
				expireInSeconds: CAPTURE_CARD_JOB_EXPIRE_SECONDS
			}
		);
		return 'enqueued';
	} catch {
		return 'skipped';
	} finally {
		await boss.stop({ graceful: false }).catch(() => undefined);
	}
}

function toReadyCard(
	shared: CaptureCardView,
	capture: CaptureForOwner
): PlanningCaptureCard {
	const sentence = capture.sentence?.trim() ? capture.sentence.trim() : null;
	const cardStatus =
		shared.status === 'unreviewed'
			? 'unreviewed'
			: shared.status === 'validated'
				? 'validated'
				: null;
	return {
		senseId: shared.senseId,
		form: shared.form,
		ipa: shared.ipa,
		definition: shared.definition,
		exampleOtherRegister: shared.exampleOtherRegister,
		partners: shared.partners,
		family: shared.family,
		metaphor: shared.metaphor,
		nowYou: shared.nowYou,
		bookSentence: sentence,
		exampleContext: sentence,
		cardSource: 'ai',
		cardId: null,
		cardStatus,
		generationState: 'ready',
		minimalReason: null,
		captureId: capture.id
	};
}

async function findCaptureForOwner(
	learnerId: string,
	senseId: string,
	learnerItemId: string
): Promise<CaptureForOwner | null> {
	const content = getContent();
	const captures = (await content.captures.listCaptures(learnerId)) as Array<{
		id: string;
		senseId?: string | null;
		learnerItemId?: string | null;
		selection?: string;
		sentence?: string | null;
	}>;
	const forSense = captures.filter((capture) => capture.senseId === senseId);
	const own = forSense.filter((capture) => capture.learnerItemId === learnerItemId);
	const pick =
		own.find((capture) => capture.sentence?.trim()) ??
		own[0] ??
		forSense.find((capture) => capture.sentence?.trim()) ??
		forSense[0];
	if (!pick) return null;
	return {
		id: pick.id,
		senseId: pick.senseId ?? null,
		learnerItemId: pick.learnerItemId ?? null,
		selection: pick.selection ?? '',
		sentence: pick.sentence ?? null
	};
}

async function buildMinimalForOwner(
	senseId: string,
	capture: CaptureForOwner,
	reason: 'no_consent' | 'reported' | 'llm_unavailable' | 'not_ready'
): Promise<PlanningCaptureCard | null> {
	const built = await getContent().captureCards.buildMinimal({
		senseId,
		captureId: capture.id,
		minimalReason: reason,
		sentence: capture.sentence,
		selection: capture.selection
	});
	if (!built.ok) return null;
	const card = built.card;
	return {
		senseId,
		form: card.form,
		ipa: null,
		definition: card.definition,
		exampleOtherRegister: null,
		partners: [],
		family: [],
		metaphor: null,
		nowYou: card.nowYou,
		bookSentence: card.exampleContext,
		exampleContext: card.exampleContext,
		cardSource: 'minimal',
		cardId: null,
		cardStatus: null,
		generationState: 'minimal',
		minimalReason: reason,
		captureId: card.captureId
	};
}

const gateway: PlanningCaptureCardsGateway = {
	async getFirstEncounterCard(input) {
		const content = getContent();
		const cards = content.captureCards;
		if (
			!cards ||
			typeof cards.get !== 'function' ||
			typeof cards.buildMinimal !== 'function' ||
			typeof cards.report !== 'function'
		) {
			return null;
		}
		const capture = await findCaptureForOwner(
			input.learnerId,
			input.senseId,
			input.learnerItemId
		);
		if (!capture) return null;
		const shared = await cards.get(input.senseId);
		const consent = await getLlmTransferGuard()
			.hasConsent(input.learnerId)
			.catch(() => false);
		// Sin consentimiento no se muestra contenido AI (aunque exista ficha) y
		// no se encola nada (RN-69).
		if (!consent) return buildMinimalForOwner(input.senseId, capture, 'no_consent');
		if (shared) {
			if (shared.status === 'reported') {
				return buildMinimalForOwner(input.senseId, capture, 'reported');
			}
			return toReadyCard(shared, capture);
		}
		// No hay ficha: on-demand SOLO encola (nunca llama al LLM) y devuelve mínima.
		if (!captureCardLlmAvailable()) {
			return buildMinimalForOwner(input.senseId, capture, 'llm_unavailable');
		}
		await enqueueCaptureCardJob(input.senseId).catch(() => 'skipped');
		return buildMinimalForOwner(input.senseId, capture, 'not_ready');
	},

	async isReported(senseId) {
		try {
			const card = await getContent().captureCards.get(senseId);
			return card?.status === 'reported';
		} catch {
			return false;
		}
	},

	async report(learnerId, senseId) {
		void learnerId;
		try {
			const cards = getContent().captureCards;
			const before = await cards.get(senseId);
			if (!before) return { status: 'not_found' as const, changed: false };
			const result = await cards.report(senseId);
			if (result.status !== 'reported') {
				return { status: 'not_found' as const, changed: false };
			}
			return { status: 'reported' as const, changed: before.status !== 'reported' };
		} catch {
			return { status: 'not_found' as const, changed: false };
		}
	}
};

/** Gateway para planning; `null` si content aún no expone `captureCards`. */
export function getCaptureCardsGateway(): PlanningCaptureCardsGateway | null {
	try {
		const content = getContent();
		if (
			!content.captureCards ||
			typeof content.captureCards.get !== 'function' ||
			typeof content.captureCards.report !== 'function' ||
			typeof content.captureCards.buildMinimal !== 'function'
		) {
			return null;
		}
		return gateway;
	} catch {
		return null;
	}
}
