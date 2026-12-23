/**
 * Matriz de autorización dirigida por tabla (autorizacion.md §6 y §8, H-005).
 *
 * Reproduce la tabla objeto × actor adaptada a ADR-041: sin tutor humano solo
 * quedan el dueño de los datos y las capacidades del admin. Cada fila se
 * comprueba contra `authorize()` en `tests/integration/identity/authorization.test.ts`.
 * Si se añade una acción a `ACTIONS` sin fila aquí, el test falla.
 */
import type { Action } from './authorization';

export type MatrixOutcome = 'allow' | '404' | '403:forbidden_role' | '403:missing_capability';

export interface PolicyMatrixRow {
	action: Action;
	/** Aprendiz dueño del recurso (o de su propia cuenta). */
	learnerOwner: MatrixOutcome;
	/** Aprendiz pidiendo el recurso de otro aprendiz. */
	learnerOther: MatrixOutcome;
	/** Cuenta con rol tutor (retirado del MVP por ADR-041). */
	tutor: MatrixOutcome;
	/** Admin con capacidad `platform`. */
	adminPlatform: MatrixOutcome;
	/** Admin con capacidad `curator`. */
	adminCurator: MatrixOutcome;
}

const FORBIDDEN = '403:forbidden_role' as const;
const MISSING = '403:missing_capability' as const;

export const POLICY_MATRIX: readonly PolicyMatrixRow[] = [
	// Cuenta propia: cualquier sesión válida.
	{
		action: 'account.read',
		learnerOwner: 'allow',
		learnerOther: 'allow',
		tutor: 'allow',
		adminPlatform: 'allow',
		adminCurator: 'allow'
	},
	{
		action: 'account.sign_out',
		learnerOwner: 'allow',
		learnerOther: 'allow',
		tutor: 'allow',
		adminPlatform: 'allow',
		adminCurator: 'allow'
	},
	{
		action: 'account.sign_out_all',
		learnerOwner: 'allow',
		learnerOther: 'allow',
		tutor: 'allow',
		adminPlatform: 'allow',
		adminCurator: 'allow'
	},
	{
		action: 'api.authenticated',
		learnerOwner: 'allow',
		learnerOther: 'allow',
		tutor: 'allow',
		adminPlatform: 'allow',
		adminCurator: 'allow'
	},
	// Superficies del aprendiz.
	{
		action: 'learner.app.access',
		learnerOwner: 'allow',
		learnerOther: 'allow',
		tutor: FORBIDDEN,
		adminPlatform: FORBIDDEN,
		adminCurator: FORBIDDEN
	},
	{
		action: 'learner.api.access',
		learnerOwner: 'allow',
		learnerOther: 'allow',
		tutor: FORBIDDEN,
		adminPlatform: FORBIDDEN,
		adminCurator: FORBIDDEN
	},
	// Datos de aprendizaje: solo su dueño; el admin no los lee (§11.1).
	{
		action: 'learner.data.read',
		learnerOwner: 'allow',
		learnerOther: '404',
		tutor: FORBIDDEN,
		adminPlatform: FORBIDDEN,
		adminCurator: FORBIDDEN
	},
	{
		action: 'learner.data.write',
		learnerOwner: 'allow',
		learnerOther: '404',
		tutor: FORBIDDEN,
		adminPlatform: FORBIDDEN,
		adminCurator: FORBIDDEN
	},
	{
		action: 'learner.data.delete',
		learnerOwner: 'allow',
		learnerOther: '404',
		tutor: FORBIDDEN,
		adminPlatform: FORBIDDEN,
		adminCurator: FORBIDDEN
	},
	// Consola admin: capacidades platform.
	{
		action: 'admin.console.access',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: 'allow',
		adminCurator: MISSING
	},
	{
		action: 'admin.invitations.read',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: 'allow',
		adminCurator: MISSING
	},
	{
		action: 'admin.invitation.create',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: 'allow',
		adminCurator: MISSING
	},
	{
		action: 'admin.invitation.revoke',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: 'allow',
		adminCurator: MISSING
	},
	{
		action: 'admin.account.read',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: 'allow',
		adminCurator: MISSING
	},
	{
		action: 'admin.account.disable',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: 'allow',
		adminCurator: MISSING
	},
	{
		action: 'admin.role.assign',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: 'allow',
		adminCurator: MISSING
	},
	{
		action: 'admin.audit.read',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: 'allow',
		adminCurator: MISSING
	},
	{
		action: 'admin.spend.read',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: 'allow',
		adminCurator: MISSING
	},
	// Contenido: capacidad curator.
	{
		action: 'admin.content.manage',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: MISSING,
		adminCurator: 'allow'
	},
	// Retiradas por ADR-041: nadie las ejecuta.
	{
		action: 'tutor.console.access',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: FORBIDDEN,
		adminCurator: FORBIDDEN
	},
	{
		action: 'tutor.students.read',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: FORBIDDEN,
		adminCurator: FORBIDDEN
	},
	{
		action: 'tutor.student.plan.adjust',
		learnerOwner: FORBIDDEN,
		learnerOther: FORBIDDEN,
		tutor: FORBIDDEN,
		adminPlatform: FORBIDDEN,
		adminCurator: FORBIDDEN
	}
];
