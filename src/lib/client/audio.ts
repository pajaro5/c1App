/**
 * H-401 bis · utilidades de audio para reproductores de Listening.
 *
 * La CSP de H-209 permite `media-src 'self' blob:` (no `data:`). El servidor
 * entrega el audio como data URL solo en `?/play`/review; aquí se convierte a
 * blob URL para que el navegador pueda decodificarlo. Los blobs se revocan en
 * el componente que los crea.
 */
export type ReviewPlayerState = 'paused' | 'playing' | 'ended';

export function isDataAudioUrl(value: string): boolean {
  return /^data:audio\/[a-z0-9.+-]+(?:;[^,]*)?;base64,/i.test(value);
}

export function dataAudioUrlToBlobUrl(dataUrl: string): string | null {
  if (!isDataAudioUrl(dataUrl)) return null;
  try {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    const meta = dataUrl.slice(0, comma);
    if (!/;base64$/i.test(meta)) return null;
    const mime = /^data:([^;,]+)/i.exec(meta)?.[1] ?? 'audio/mpeg';
    const binary = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  } catch {
    return null;
  }
}

/** `0:12` / `1:30` (minutos sin cero a la izquierda). */
export function formatAudioTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
