/** Share of the gauge reserved for the real file transfer. The rest is server-side AI analysis. */
export const UPLOAD_PERCENT_CAP = 20

/** Analysis eases toward this ceiling and only reaches 100 when the request finishes. */
export const ANALYSIS_PERCENT_CAP = 95

/**
 * Time constant for the exponential ease. With a 14s tau the gauge is near
 * ~50% after ~7s of analysis, ~89% at 35s and ~92% at 45s, and it keeps
 * creeping instead of parking on an early number.
 */
export const ANALYSIS_TAU_MS = 14_000

export type ExamUploadPhase = 'idle' | 'uploading' | 'analyzing' | 'done'

export function uploadTransferPercent(fraction: number): number {
  if (!Number.isFinite(fraction)) return 0
  const clamped = Math.min(1, Math.max(0, fraction))
  return clamped * UPLOAD_PERCENT_CAP
}

/** Asymptotic ease from the end of the upload phase toward ~95%. Never hits 100. */
export function analysisPhasePercent(elapsedMs: number): number {
  const elapsed = Math.max(0, elapsedMs)
  const span = ANALYSIS_PERCENT_CAP - UPLOAD_PERCENT_CAP
  const value = UPLOAD_PERCENT_CAP + span * (1 - Math.exp(-elapsed / ANALYSIS_TAU_MS))
  return Math.min(ANALYSIS_PERCENT_CAP - 0.05, value)
}

export function displayPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0
  return Math.round(Math.min(100, Math.max(0, percent)))
}

export function stageMessage(percent: number, fileCount: number, phase: ExamUploadPhase): string {
  const many = fileCount > 1
  if (percent >= 99.5) return 'Análise concluída!'
  if (phase === 'uploading' || phase === 'idle') {
    return many ? `Enviando ${fileCount} arquivos...` : 'Enviando arquivo...'
  }
  if (percent < 50) return many ? 'Lendo os exames...' : 'Lendo o exame...'
  if (percent < 78) return 'Extraindo indicadores...'
  return 'Finalizando análise...'
}

export function isAbortError(err: unknown): boolean {
  return !!err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError'
}
