/**
 * Política de grupo de rutas (autorizacion.md §3.2, adaptada a ADR-041).
 * Las rutas no deciden: el hook aplica esta política antes de resolver y cada
 * acción/endpoint vuelve a llamar a `authorize` para su acción concreta.
 * `/tutor` no existe en el MVP; no se mapea ninguna ruta de tutor.
 */
import type { Action } from '../modules/identity/application/authorization';

export interface RouteAccess {
	action: Action;
	kind: 'page' | 'api';
}

/**
 * RN-57/RN-60: no se puede llamar directamente a `/auth/signin/*` de Auth.js
 * para saltarse el límite de solicitudes (5/hora) y la auditoría con hash de
 * nuestro flujo; esas peticiones vuelven a `/sign-in`. El flujo legítimo pasa
 * por nuestras form actions, que invocan a Auth.js en el servidor.
 */
export function isDirectAuthSignInPath(pathname: string): boolean {
	return pathname === '/auth/signin' || pathname.startsWith('/auth/signin/');
}

export function policyForRequest(_method: string, rawPathname: string): RouteAccess | null {
	const path =
		rawPathname.length > 1 && rawPathname.endsWith('/')
			? rawPathname.replace(/\/+$/, '')
			: rawPathname;

	if (path === '/account' || path.startsWith('/account/')) {
		return { action: 'account.read', kind: 'page' };
	}
	// H-608 · MyData (exportar/borrar mis datos): la página exige sesión y,
	// además, rol learner en su load/acciones.
	if (path === '/my-data' || path.startsWith('/my-data/')) {
		return { action: 'account.read', kind: 'page' };
	}
	if (path === '/admin/content' || path.startsWith('/admin/content/')) {
		return { action: 'admin.content.manage', kind: 'page' };
	}
	if (path === '/admin' || path.startsWith('/admin/')) {
		return { action: 'admin.console.access', kind: 'page' };
	}
	if (path === '/app' || path.startsWith('/app/')) {
		return { action: 'learner.app.access', kind: 'page' };
	}

	// API: los endpoints de auth públicos se validan en su handler.
	if (path === '/api/v1/auth' || path.startsWith('/api/v1/auth/')) return null;
	if (path === '/api/v1/me') return { action: 'account.read', kind: 'api' };
	if (path === '/api/v1/admin/content' || path.startsWith('/api/v1/admin/content/')) {
		return { action: 'admin.content.manage', kind: 'api' };
	}
	if (path.startsWith('/api/v1/admin')) return { action: 'admin.console.access', kind: 'api' };
	if (path.startsWith('/api/v1/learner')) return { action: 'learner.api.access', kind: 'api' };
	if (path.startsWith('/api/v1/tutor')) return { action: 'tutor.console.access', kind: 'api' };
	if (path.startsWith('/api/v1/')) return { action: 'api.authenticated', kind: 'api' };

	return null;
}
