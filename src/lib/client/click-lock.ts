/**
 * H-320 · Sin doble clic.
 *
 * Un clic en cualquier `<button>` lo deja bloqueado (aria-disabled + sin
 * puntero ni activación por teclado, con la apariencia de deshabilitado)
 * durante al menos 1 s. Si el clic dispara una petición (formulario con
 * `use:enhance`/fetch, envío de datos o audio que carga un recurso), sigue
 * bloqueado hasta que la petición termina. Los botones de envío se consideran
 * pendientes hasta que termina su fetch; si el envío es nativo y navega, el
 * botón desaparece con la página y un temporizador de seguridad lo libera.
 *
 * No se usa `disabled` nativo a propósito: los componentes Svelte controlan
 * ese atributo con su propio estado (`submitting`, `answered`…) y un
 * temporizador no debe volver a habilitar un botón que la pantalla ya
 * deshabilitó. El bloqueo es de comportamiento (click en captura) y de
 * accesibilidad (`aria-disabled`).
 */
const MIN_LOCK_MS = 1000;
const SUBMIT_SAFETY_MS = 30_000;
const FETCH_WINDOW_MS = 400;

interface ClickLock {
	button: HTMLButtonElement;
	startedAt: number;
	minUntil: number;
	awaitingFetch: boolean;
	sawFetch: boolean;
	hadAriaDisabled: boolean;
	previousAriaDisabled: string | null;
	timer: number | null;
	safety: number | null;
}

const locks = new WeakMap<HTMLButtonElement, ClickLock>();
const active = new Set<ClickLock>();
let installed = false;
let inflight = 0;
let previousFetch: typeof window.fetch | null = null;

function release(lock: ClickLock): void {
	if (!active.has(lock)) return;
	active.delete(lock);
	locks.delete(lock.button);
	if (lock.timer !== null) window.clearTimeout(lock.timer);
	if (lock.safety !== null) window.clearTimeout(lock.safety);
	if (lock.button.isConnected) {
		lock.button.dataset.clickLocked = 'false';
		if (lock.hadAriaDisabled) {
			if (lock.previousAriaDisabled === null) lock.button.removeAttribute('aria-disabled');
			else lock.button.setAttribute('aria-disabled', lock.previousAriaDisabled);
		} else {
			lock.button.removeAttribute('aria-disabled');
		}
	}
}

function releaseAllAwaiting(): void {
	if (inflight > 0) return;
	const now = Date.now();
	for (const lock of [...active]) {
		if (!lock.awaitingFetch) continue;
		const remaining = lock.minUntil - now;
		if (remaining <= 0) {
			release(lock);
		} else if (lock.timer === null) {
			lock.timer = window.setTimeout(() => {
				lock.timer = null;
				if (inflight === 0) release(lock);
			}, remaining);
		}
	}
}

function markFetchStart(): void {
	const now = Date.now();
	for (const lock of active) {
		if (lock.awaitingFetch) {
			lock.sawFetch = true;
			continue;
		}
		// Un botón normal que lanza un fetch (audio, gloss, carga) también
		// espera a que termine: se asocia al clic si acaba de pulsarse.
		if (now - lock.startedAt <= FETCH_WINDOW_MS) {
			lock.awaitingFetch = true;
			lock.sawFetch = true;
			if (lock.safety === null) {
				lock.safety = window.setTimeout(() => {
					lock.safety = null;
					if (inflight === 0) release(lock);
				}, SUBMIT_SAFETY_MS);
			}
		}
	}
}

function markFetchEnd(): void {
	inflight = Math.max(0, inflight - 1);
	if (inflight === 0) releaseAllAwaiting();
}

function installFetchTracking(): void {
	if (previousFetch || typeof window.fetch !== 'function') return;
	previousFetch = window.fetch.bind(window);
	window.fetch = async (...args: Parameters<typeof fetch>): Promise<Response> => {
		inflight += 1;
		markFetchStart();
		try {
			return await previousFetch!(...args);
		} finally {
			markFetchEnd();
		}
	};
}

function onClickCapture(event: MouseEvent): void {
	const target = event.target;
	if (!(target instanceof Element)) return;
	const button = target.closest('button');
	if (!(button instanceof HTMLButtonElement)) return;
	if (button.disabled) return;
	const existing = locks.get(button);
	if (existing) {
		// Segundo clic (o Enter/Space repetido): no debe volver a disparar.
		event.preventDefault();
		event.stopPropagation();
		event.stopImmediatePropagation();
		return;
	}
	button.dataset.clickLocked = 'true';
	const hadAriaDisabled = button.hasAttribute('aria-disabled');
	const previousAriaDisabled = button.getAttribute('aria-disabled');
	button.setAttribute('aria-disabled', 'true');
	const isSubmit =
		button.type === 'submit' ||
		button.hasAttribute('formaction') ||
		button.dataset.awaitResponse === 'true';
	const now = Date.now();
	const lock: ClickLock = {
		button,
		startedAt: now,
		minUntil: now + MIN_LOCK_MS,
		awaitingFetch: isSubmit,
		sawFetch: false,
		hadAriaDisabled,
		previousAriaDisabled,
		timer: null,
		safety: null
	};
	locks.set(button, lock);
	active.add(lock);
	if (isSubmit) {
		lock.safety = window.setTimeout(() => {
			lock.safety = null;
			if (inflight === 0) release(lock);
		}, SUBMIT_SAFETY_MS);
	}
	lock.timer = window.setTimeout(() => {
		lock.timer = null;
		if (lock.awaitingFetch && inflight > 0) return;
		release(lock);
	}, MIN_LOCK_MS);
}

function onKeyCapture(event: KeyboardEvent): void {
	if (event.key !== 'Enter' && event.key !== ' ') return;
	const target = event.target;
	if (!(target instanceof HTMLElement)) return;
	const button = target.closest('button');
	if (!(button instanceof HTMLButtonElement)) return;
	const lock = locks.get(button);
	if (!lock) return;
	event.preventDefault();
	event.stopPropagation();
	event.stopImmediatePropagation();
}

/**
 * Instala el bloqueo global una sola vez (idempotente). Devuelve la limpieza
 * para el layout raíz.
 */
export function installClickLock(): () => void {
	if (installed) return () => undefined;
	installed = true;
	installFetchTracking();
	document.addEventListener('click', onClickCapture, true);
	document.addEventListener('keydown', onKeyCapture, true);
	return () => {
		document.removeEventListener('click', onClickCapture, true);
		document.removeEventListener('keydown', onKeyCapture, true);
		for (const lock of [...active]) release(lock);
		installed = false;
	};
}
