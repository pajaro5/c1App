/**
 * H-401 · integración (c1_test): Stage 2 (save/pause/route), Listening con
 * plays atómicos (2/3.ª `no_plays_left`), autosave/submit/review read-only,
 * hub, y observaciones/estimates/CU-59 idempotentes al entregar LX3.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	pool,
	resetLearnerTables
} from '../learner/helpers';
import { insertContentReleaseFixture } from './h401-release';
import {
	Placement2Error,
	continueToBlock3,
	getListeningView,
	getPlacement2HubState,
	getStage2View,
	playListening,
	saveListeningAnswer,
	saveListeningWord,
	updateListeningWord,
	saveStage2Part,
	submitListeningExtract
} from '../../../src/lib/server/placement2';
import {
	loadListeningContent,
	loadStage2Content
} from '../../../src/lib/server/placement2';
import { getContent } from '../../../src/lib/server/content';
import { listeningTokens } from '../../../src/lib/shared/listening-words';

let releaseId = 'h401-placement2-test-release';

async function seedLearner(): Promise<{ learnerId: string }> {
	// Idempotente y justo antes del INSERT: la suite de content puede resetear
	// `content.content_releases` en paralelo sobre c1_test.
	releaseId = await insertContentReleaseFixture(releaseId);
	const { learnerId } = await createLearnerUser();
	const priors = {
		reading: { score: 180, sigma: 15 },
		use_of_english: { score: 180, sigma: 15 },
		writing: { score: 180, sigma: 15 },
		listening: { score: 180, sigma: 15 },
		speaking: { score: 180, sigma: 15 }
	};
	await pool.query(
		`insert into learner.profiles (learner_id, self_assessment, updated_at)
		 values ($1, $2::jsonb, now())
		 on conflict (learner_id) do update set self_assessment = excluded.self_assessment`,
		[
			learnerId,
			JSON.stringify({
				instrumentVersion: 'test',
				answers: {},
				priors,
				completedAt: '2026-03-01T10:00:00.000Z'
			})
		]
	);
	await pool.query(
		`insert into assessment.placement_sessions
		 (id, learner_id, block, status, stage2_route, content_release_id, started_at, completed_at, result)
		 values ($1,$2,1,'completed','hard',$3,now(),now(),$4::jsonb)`,
		[
			randomUUID(),
			learnerId,
			releaseId,
			JSON.stringify({
				version: 1,
				scoringVersion: 'placement-vocab-v1',
				wordAnswers: {},
				phaveAnswers: {},
				stage1: {
					answers: {},
					correct: 10,
					total: 12,
					route: 'hard',
					sections: {
						reading: { correctItems: 6, totalItems: 7, marksEarned: 9, marksPossible: 12 },
						use_of_english: { correctItems: 4, totalItems: 5, marksEarned: 6, marksPossible: 8 }
					},
					completedAt: '2026-03-01T10:05:00.000Z'
				}
			})
		]
	);
	return { learnerId };
}

async function cleanup(learnerId: string): Promise<void> {
	for (const statement of [
		'delete from assessment.score_observations where learner_id=$1',
		'delete from assessment.estimates where learner_id=$1',
		'delete from assessment.placement_sessions where learner_id=$1',
		'delete from learner.profiles where learner_id=$1'
	]) {
		await pool.query(statement, [learnerId]);
	}
}

beforeAll(async () => {
	await acquireTestLock();
	releaseId = await insertContentReleaseFixture(releaseId);
});
afterAll(async () => {
	await resetLearnerTables();
	await closeAll();
});
beforeEach(async () => {
	// limpieza de restos de tests previos de este archivo
	await pool.query(
		`delete from learner.profiles where learner_id in (
		   select learner_id from assessment.placement_sessions where block=2 and result->>'scoringVersion'='placement-block2-v1'
		 )`
	);
});

describe('H-401 · bloque 2', () => {
	it('hub → stage2 → listening: plays atómicos 2/3.ª, autosave, review read-only, observaciones/estimates/CU-59 idempotentes', async () => {
		const { learnerId } = await seedLearner();
		try {
			const hub0 = await getPlacement2HubState(learnerId);
			expect(hub0).toMatchObject({ nextStep: 'stage2', completedBlocks: 1, state: 'not_started' });

			const stage2 = await getStage2View(learnerId);
			expect(stage2.status).toBe('ok');
			if (stage2.status !== 'ok') return;
			expect(stage2.view.route).toBe('hard');
			expect(stage2.view.parts.map((part) => part.part)).toEqual([1, 2, 3, 4, 5]);
			expect(stage2.view.parts.reduce((sum, part) => sum + part.items.length, 0)).toBe(14);
			// Sin claves/explicaciones en la vista pública.
			expect(JSON.stringify(stage2.view)).not.toMatch(/"answer"|"answer_text"|"explanation"/);

			// Una parte a la vez; respuesta vacía permitida; última → listening.
			for (const part of [1, 2, 3, 4] as const) {
				const result = await saveStage2Part(learnerId, { part, answers: '{}' });
				expect(result.completed).toBe(false);
				expect(result.nextPart).toBe(part + 1);
			}
			const last = await saveStage2Part(learnerId, { part: 5, answers: '{}' });
			expect(last.completed).toBe(true);
			const stage2Done = await getStage2View(learnerId);
			expect(stage2Done.status).toBe('stage2_completed');

			const listening = await getListeningView(learnerId);
			expect(listening.status).toBe('ok');
			if (listening.status !== 'ok') return;
			expect(listening.view.state).toBe('block');
			expect(listening.view.extracts.map((extract) => extract.id)).toEqual(['LX1', 'LX3']);
			expect(listening.view.extracts.every((extract) => extract.transcript === null && extract.audioUrl === null)).toBe(true);
			// H-313: durante la prueba no hay turnos ni nombres de hablante; solo review.
			expect(listening.view.extracts.every((extract) => extract.turns === null)).toBe(true);
			expect(JSON.stringify(listening.view)).not.toContain('data:audio');
			// H-314: durante la prueba no se puede guardar ni triagear palabras.
			await expect(
				saveListeningWord(learnerId, { extractId: 'LX1', turnIndex: 0, start: 0, end: 1 })
			).rejects.toMatchObject({ code: 'invalid_state', status: 409 });

			// Plays atómicos: 5 concurrentes → exactamente 2 éxitos y 3 no_plays_left.
			const attempts = await Promise.allSettled(
				Array.from({ length: 5 }, () => playListening(learnerId, 'LX1'))
			);
			const ok = attempts.filter((attempt) => attempt.status === 'fulfilled');
			const failed = attempts.filter((attempt) => attempt.status === 'rejected');
			expect(ok).toHaveLength(2);
			expect(failed).toHaveLength(3);
			for (const attempt of ok) {
				if (attempt.status === 'fulfilled') {
					expect(attempt.value.audioUrl.startsWith('data:audio/mpeg;base64,')).toBe(true);
					expect(attempt.value.playsUsed).toBeLessThanOrEqual(2);
				}
			}
			for (const attempt of failed) {
				if (attempt.status === 'rejected') {
					expect(attempt.reason).toBeInstanceOf(Placement2Error);
					expect((attempt.reason as Placement2Error).code).toBe('no_plays_left');
					expect((attempt.reason as Placement2Error).status).toBe(409);
				}
			}
			const afterPlays = await getListeningView(learnerId);
			if (afterPlays.status === 'ok') {
				expect(afterPlays.view.extracts[0]?.playsUsed).toBe(2);
				expect(afterPlays.view.extracts[0]?.playsLeft).toBe(0);
			}
			await expect(playListening(learnerId, 'LX1')).rejects.toMatchObject({
				code: 'no_plays_left',
				status: 409
			});

			const listenContent = await loadListeningContent();
			const lx1 = listenContent.extracts.find((extract) => extract.id === 'LX1')!;
			const lx3 = listenContent.extracts.find((extract) => extract.id === 'LX3')!;
			// Encargo tanda 2 · hallazgo 35: sin respuestas, submit devuelve
			// missing_answers con los ids que faltan (en orden de pregunta) y no
			// inventa respuestas ni envía el extracto.
			await expect(submitListeningExtract(learnerId, 'LX1')).rejects.toMatchObject({
				code: 'missing_answers',
				status: 400,
				missingItemIds: lx1.items.map((item) => item.id)
			});
			// Parcial: con la primera respondida, solo faltan las demás.
			await saveListeningAnswer(learnerId, {
				extractId: 'LX1',
				itemId: lx1.items[0]!.id,
				answer: '0'
			});
			await expect(submitListeningExtract(learnerId, 'LX1')).rejects.toMatchObject({
				code: 'missing_answers',
				status: 400,
				missingItemIds: lx1.items.slice(1).map((item) => item.id)
			});
			for (const item of lx1.items) {
				await saveListeningAnswer(learnerId, {
					extractId: 'LX1',
					itemId: item.id,
					answer: '0'
				});
			}
			await submitListeningExtract(learnerId, 'LX1');
			const mid = await getListeningView(learnerId);
			if (mid.status === 'ok') {
				expect(mid.view.state).toBe('block');
				expect(mid.view.currentExtract).toBe('LX3');
			}
			// LX3 se puede reproducir 2 veces; respuestas y submit → review.
			await playListening(learnerId, 'LX3');
			await playListening(learnerId, 'LX3');
			for (const item of lx3.items) {
				await saveListeningAnswer(learnerId, {
					extractId: 'LX3',
					itemId: item.id,
					answer: '0'
				});
			}
			const submitted = await submitListeningExtract(learnerId, 'LX3');
			expect(submitted.review).toBe(true);

			const review = await getListeningView(learnerId);
			expect(review.status).toBe('ok');
			if (review.status !== 'ok') return;
			expect(review.view.state).toBe('review');
			expect(review.view.continueHref).toBe('/app/placement/writing');
			expect(review.view.extracts.every((extract) => typeof extract.transcript === 'string' && extract.transcript.length > 0)).toBe(true);
			expect(review.view.extracts.every((extract) => typeof extract.audioUrl === 'string')).toBe(true);
			// H-313: turnos con nombre completo de `voices[].name`; sin voz → name null
			// (la UI conserva la etiqueta actual). Se deriva del contenido, sin
			// hardcodear nombres ni texto de guion.
			const listeningContent = await loadListeningContent();
			for (const extractView of review.view.extracts) {
				const raw = listeningContent.extracts.find((extract) => extract.id === extractView.id);
				expect(raw, `extracto ${extractView.id} en content`).toBeTruthy();
				if (!raw) continue;
				expect(extractView.turns).not.toBeNull();
				expect(extractView.turns!.map((turn) => turn.speaker)).toEqual(
					raw.script.map((line) => line.speaker)
				);
				expect(extractView.turns!.map((turn) => turn.text)).toEqual(raw.script.map((line) => line.text));
				for (const turn of extractView.turns!) {
					const voice = raw.voices?.find((entry) => entry.speaker === turn.speaker);
					const expected = typeof voice?.name === 'string' && voice.name.trim() ? voice.name.trim() : null;
					expect(turn.name, `nombre de ${turn.speaker} en ${extractView.id}`).toBe(expected);
				}
			}
			const lx1Review = review.view.extracts.find((extract) => extract.id === 'LX1');
			expect(lx1Review?.turns?.some((turn) => typeof turn.name === 'string' && turn.name.length > 0)).toBe(true);
			const withoutVoices = review.view.extracts.find(
				(extract) => !(listeningContent.extracts.find((raw) => raw.id === extract.id)?.voices?.length)
			);
			if (withoutVoices) {
				expect(withoutVoices.turns?.every((turn) => turn.name === null), 'fallback a etiqueta actual').toBe(true);
			}

			// H-314: guardar una palabra/chunk de la transcripción (solo review) con
			// origen `listening`, glosa C-11 y triage del lector; luego confirmar
			// high_value y seguir el camino a primer encuentro (ítem captured +
			// contexto book con la frase del turno).
			await expect(
				saveListeningWord(learnerId, { extractId: 'LX1', turnIndex: 0, start: 0, end: 0 })
			).rejects.toMatchObject({ code: 'invalid_selection', status: 400 });
			await expect(
				updateListeningWord(learnerId, {
					captureId: randomUUID(),
					triageFinal: 'high_value'
				})
			).rejects.toMatchObject({ code: 'invalid_capture', status: 404 });
			const firstTurn = review.view.extracts.find((extract) => extract.id === 'LX1')!.turns![0]!;
			let savedCaptureId: string | null = null;
			let savedWordSelection = '';
			let savedItemId: string | null = null;
			for (const token of listeningTokens(firstTurn.text).filter((entry) => entry.word).slice(0, 12)) {
				const gloss = await getContent().captures.gloss(token.text);
				if (!gloss.gloss) continue;
				const saved = await saveListeningWord(learnerId, {
					extractId: 'LX1',
					turnIndex: 0,
					start: token.start,
					end: token.end
				});
				const captured = (await getContent().captures.listCaptures(learnerId, { origin: 'listening' })).find(
					(entry) => entry.id === saved.captureId
				);
				expect(captured, 'captura listening guardada').toBeTruthy();
				if (!captured) continue;
				expect(captured.origin).toBe('listening');
				expect(captured.chapterId).toBeNull();
				expect(captured.selection).toBe(token.text);
				expect(captured.sentence).toBe(firstTurn.text);
				expect(captured.gloss).toBe(gloss.gloss);
				expect(captured.triageSuggested).toBeTruthy();
				expect(captured.triageRulesVersion).toBe('triage-v1');
				expect(captured.triageFinal).toBe(captured.triageSuggested);
				await updateListeningWord(learnerId, {
					captureId: captured.id,
					triageFinal: 'high_value',
					senseId: captured.senseCandidates[0]?.senseId ?? null
				});
				const item = await pool.query<{ id: string; mastery_state: string; origin: string }>(
					`select id, mastery_state, origin from learner.learner_items
					  where id = (select learner_item_id from content.captures where id=$1)`,
					[captured.id]
				);
				if (item.rows[0]?.mastery_state !== 'captured') continue;
				savedCaptureId = captured.id;
				savedWordSelection = captured.selection;
				savedItemId = item.rows[0].id;
				expect(item.rows[0].origin).toBe('capture');
				break;
			}
			expect(savedCaptureId, 'palabra guardada con ítem captured').toBeTruthy();
			expect(savedItemId).toBeTruthy();
			const context = await pool.query<{ kind: string; text: string; source: string }>(
				`select kind, text, source from learner.contexts where learner_id=$1 and source=$2`,
				[learnerId, savedCaptureId]
			);
			expect(context.rows[0]).toMatchObject({ kind: 'book', source: savedCaptureId });
			expect(context.rows[0]!.text).toBe(firstTurn.text);
			const savedView = await getListeningView(learnerId);
			expect(savedView.status).toBe('ok');
			if (savedView.status === 'ok') {
				const savedWord = savedView.view.savedWords.find((entry) => entry.id === savedCaptureId);
				expect(savedWord, 'palabra guardada visible en review').toBeTruthy();
				expect(savedWord?.selection).toBe(savedWordSelection);
				expect(savedWord?.origin).toBe('listening');
				expect(savedWord?.triageFinal).toBe('high_value');
			}
			await expect(
				saveListeningAnswer(learnerId, { extractId: 'LX1', itemId: lx1.items[0]!.id, answer: '0' })
			).rejects.toMatchObject({ code: 'invalid_state', status: 409 });
			await expect(submitListeningExtract(learnerId, 'LX3')).rejects.toMatchObject({
				code: 'invalid_state',
				status: 409
			});

			// Hub tras review + DB: bloque 2 completed, bloque 3 no existe.
			const hub1 = await getPlacement2HubState(learnerId);
			expect(hub1).toMatchObject({ nextStep: 'block3', completedBlocks: 2, state: 'review' });
			const block2 = await pool.query<{ id: string; status: string; completed_at: Date | null }>(
				`select id, status, completed_at from assessment.placement_sessions where learner_id=$1 and block=2`,
				[learnerId]
			);
			expect(block2.rows[0]).toMatchObject({ status: 'completed' });
			expect(block2.rows[0]?.completed_at).not.toBeNull();
			expect(
				(await pool.query('select 1 from assessment.placement_sessions where learner_id=$1 and block=3', [learnerId]))
					.rows
			).toHaveLength(0);

			// Observaciones σ9/σ9/σ12 + 5 estimates; idempotente ante reload/continue.
			const obs = await pool.query<{ skill: string; sd: string; source: string; ref_id: string }>(
				`select skill, sd, source, ref_id from assessment.score_observations
				  where learner_id=$1 order by skill`,
				[learnerId]
			);
			expect(obs.rows).toHaveLength(3);
			expect(obs.rows.map((row) => row.skill).sort()).toEqual(['listening', 'reading', 'use_of_english']);
			expect(obs.rows.every((row) => row.source === 'placement' && row.ref_id === block2.rows[0]!.id)).toBe(true);
			const sds = Object.fromEntries(obs.rows.map((row) => [row.skill, Number(row.sd)]));
			expect(sds).toEqual({ reading: 9, use_of_english: 9, listening: 12 });
			const estimates1 = await pool.query<{ skill: string; mean: string }>(
				`select skill, mean from assessment.estimates where learner_id=$1`,
				[learnerId]
			);
			expect(estimates1.rows).toHaveLength(5);
			const before = estimates1.rows.length;
			await getListeningView(learnerId);
			await continueToBlock3(learnerId);
			await getListeningView(learnerId);
			const estimates2 = await pool.query<{ n: number }>(
				`select count(*)::int n from assessment.estimates where learner_id=$1`,
				[learnerId]
			);
			const obs2 = await pool.query<{ n: number }>(
				`select count(*)::int n from assessment.score_observations where learner_id=$1`,
				[learnerId]
			);
			expect(estimates2.rows[0]?.n).toBe(before);
			expect(obs2.rows[0]?.n).toBe(3);
			// Sin score en la vista de listening.
			expect(JSON.stringify(review.view)).not.toMatch(/"score"|"accuracy"|"pass"|"fail"/i);
		} finally {
			await cleanup(learnerId);
		}
	});

	it('RN-44: el bloque 2 usa easy si stage1.route=easy y stage2_route se fija; sin block1 → error', async () => {
		const { learnerId } = await seedLearner();
		try {
			await pool.query(
				`update assessment.placement_sessions set result = jsonb_set(result, '{stage1,route}', '"easy"')
				  where learner_id=$1 and block=1`,
				[learnerId]
			);
			const view = await getStage2View(learnerId);
			expect(view.status).toBe('ok');
			if (view.status === 'ok') expect(view.view.route).toBe('easy');
			const row = await pool.query<{ stage2_route: string }>(
				'select stage2_route from assessment.placement_sessions where learner_id=$1 and block=2',
				[learnerId]
			);
			expect(row.rows[0]?.stage2_route).toBe('easy');
			const other = await createLearnerUser();
			await expect(getStage2View(other.learnerId)).resolves.toEqual({ status: 'block1_incomplete' });
			await expect(getListeningView(other.learnerId)).resolves.toEqual({ status: 'block1_incomplete' });
			expect(await getPlacement2HubStateOrNullForTest(other.learnerId)).toBeNull();
		} finally {
			await cleanup(learnerId);
		}
	});

	it('H-405 · reassessment: stage2 guarda con round reassessment (sin status) y no toca initial', async () => {
		const { learnerId } = await seedLearner();
		try {
			// Copia la fila de bloque 1 a la ronda reassessment (mismo result/route).
			await pool.query(
				`insert into assessment.placement_sessions
				 (id, learner_id, round, block, status, stage2_route, content_release_id, started_at, completed_at, result)
				 select $1, learner_id, 'reassessment', block, status, stage2_route, content_release_id,
				        started_at, completed_at, result
				   from assessment.placement_sessions
				  where learner_id = $2 and round = 'initial' and block = 1`,
				[randomUUID(), learnerId]
			);
			const view = await getStage2View(learnerId, 'reassessment');
			expect(view.status).toBe('ok');
			const saved = await saveStage2Part(learnerId, { part: 1, answers: '{}' }, 'reassessment');
			expect(saved).toMatchObject({ completed: false, nextPart: 2 });
			const rows = await pool.query<{ round: string; status: string; result: { stage2?: { currentPart?: number } } }>(
				`select round, status, result from assessment.placement_sessions
				  where learner_id = $1 and block = 2 order by round`,
				[learnerId]
			);
			expect(rows.rows).toHaveLength(1);
			expect(rows.rows[0]).toMatchObject({ round: 'reassessment', status: 'in_progress' });
			expect(rows.rows[0]?.result.stage2?.currentPart).toBe(2);
			// El hub inicial no se contamina con la ronda de reevaluación.
			expect(
				(await pool.query(
					`select 1 from assessment.placement_sessions
					  where learner_id = $1 and round = 'initial' and block = 2`,
					[learnerId]
				)).rows
			).toHaveLength(0);
		} finally {
			await pool.query('delete from assessment.placement_sessions where learner_id = $1', [learnerId]);
			await pool.query('delete from learner.profiles where learner_id = $1', [learnerId]);
			await pool.query('delete from assessment.score_observations where learner_id = $1', [learnerId]);
			await pool.query('delete from assessment.estimates where learner_id = $1', [learnerId]);
		}
	});
});

async function getPlacement2HubStateOrNullForTest(learnerId: string): Promise<unknown> {
	const { getPlacement2HubStateOrNull } = await import('../../../src/lib/server/placement2');
	return getPlacement2HubStateOrNull(learnerId);
}

// Usado para tipar la carga de contenido de Stage 2 (sin exponer ítems).
void loadStage2Content;
