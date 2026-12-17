import { displayPercent } from '../lib/examUploadProgress'

interface ExamUploadGaugeProps {
  percent: number
  stage: string
  fileCount?: number
  onCancel?: () => void
}

const RADIUS = 52
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

export default function ExamUploadGauge({ percent, stage, fileCount = 1, onCancel }: ExamUploadGaugeProps) {
  const shown = displayPercent(percent)
  const visual = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0))
  const offset = CIRCUMFERENCE * (1 - visual / 100)
  const many = fileCount > 1

  return (
    <div className="flex flex-col items-center gap-4 py-2">
      <div
        className="relative w-40 h-40"
        role="progressbar"
        aria-valuenow={shown}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={stage}
      >
        <svg className="w-full h-full -rotate-90" viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r={RADIUS} fill="none" className="stroke-wine-line" strokeWidth="10" />
          {visual > 0.4 && (
            <circle
              cx="60"
              cy="60"
              r={RADIUS}
              fill="none"
              className="stroke-wine motion-reduce:transition-none transition-[stroke-dashoffset] duration-300 ease-out"
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={offset}
            />
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-display font-extrabold text-4xl text-wine tabular-nums leading-none">
            {shown}
            <span className="text-xl">%</span>
          </span>
        </div>
      </div>

      <div className="w-full max-w-xs" aria-hidden="true">
        <div className="h-2 rounded-full bg-wine-line overflow-hidden">
          <div
            className="h-full bg-wine rounded-full motion-reduce:transition-none transition-[width] duration-300 ease-out"
            style={{ width: `${visual}%` }}
          />
        </div>
      </div>

      <div className="text-center max-w-xs">
        <p className="text-sm font-semibold text-wine" aria-live="polite">{stage}</p>
        {many && (
          <p className="text-xs font-medium text-ink mt-1">{fileCount} arquivos nesta análise</p>
        )}
        {shown < 100 && (
          <p className="text-xs text-muted mt-1.5 leading-relaxed">
            Fotos e PDFs digitalizados levam em torno de 30 segundos. A análise continua em andamento.
          </p>
        )}
      </div>

      {onCancel && shown < 100 && (
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 text-sm font-semibold text-muted hover:text-wine transition-colors"
        >
          Cancelar
        </button>
      )}
    </div>
  )
}
