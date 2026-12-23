/**
 * Adaptadores de assessment hacia las APIs de application de content y learner
 * (H-002: assessment no importa infrastructure/schema de otros módulos).
 *
 * El composition root de la app (`src/lib/server/auth/assessment.ts`) les pasa
 * `getContent()` y `getLearner()`. Los tipos son de la capa application de
 * esos módulos; aquí solo se traduce a los puertos estrechos de assessment.
 */
import type { ContentService } from '../../content/application/content-service';
import type { LearnerService } from '../../learner/application/service';
import type {
	PlacementContentDirectory,
	PlacementLearnerGateway
} from '../../../ports/assessment';

export function createContentDirectoryAdapter(
	content: Pick<ContentService, 'releases' | 'phave'>
): PlacementContentDirectory {
	return {
		async currentReleaseId() {
			return (await content.releases.current())?.id ?? null;
		},
		async ensureReleaseId() {
			// Upsert idempotente de la release de content (nunca se inserta a mano desde assessment).
			return (await content.releases.ensure()).id;
		},
		async resolvePhaveSenseIds(refs) {
			if (refs.length === 0) return [];
			const resolved = await content.phave.resolveSenses(refs);
			return resolved.map((row) => row.senseId);
		}
	};
}

export function createLearnerGateway(learner: LearnerService): PlacementLearnerGateway {
	return {
		async isProfileComplete(learnerId) {
			const status = await learner.getPlacementProfileStatus(learnerId);
			return status.profileComplete;
		},
		async seedRecognized(learnerId, senseIds, now) {
			// Siembra `recognized` (dos tarjetas FSRS, origin=placement), idempotente.
			return learner.seedRecognizedFromPlacement(learnerId, senseIds, { now });
		},
		async getSelfAssessment(learnerId) {
			const profile = await learner.getProfileForLearner(learnerId);
			const selfAssessment = profile.selfAssessment;
			if (!selfAssessment) return null;
			const priors = selfAssessment.priors;
			return {
				priors: {
					reading: { score: priors.reading.score, sigma: priors.reading.sigma },
					use_of_english: {
						score: priors.use_of_english.score,
						sigma: priors.use_of_english.sigma
					},
					writing: { score: priors.writing.score, sigma: priors.writing.sigma },
					listening: { score: priors.listening.score, sigma: priors.listening.sigma },
					speaking: { score: priors.speaking.score, sigma: priors.speaking.sigma }
				},
				completedAt: new Date(selfAssessment.completedAt)
			};
		}
	};
}
