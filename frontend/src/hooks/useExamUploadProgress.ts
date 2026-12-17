import { useCallback, useEffect, useRef, useState } from 'react'
import {
  analysisPhasePercent,
  stageMessage,
  uploadTransferPercent,
  type ExamUploadPhase,
} from '../lib/examUploadProgress'

const COMPLETE_MS = 560
const COMPLETE_HOLD_MS = 320

export interface ExamUploadRun {
  signal: AbortSignal
  isCurrent: () => boolean
}

/**
 * Tracks exam-upload progress: real transfer mapped to 0–20%, then a smooth
 * ease toward ~95% while the server runs vision analysis, then a short
 * animation to 100% when the request resolves. Timers are cancelled on
 * completion, failure, cancellation and unmount.
 */
export function useExamUploadProgress() {
  const [percent, setPercent] = useState(0)
  const [phase, setPhase] = useState<ExamUploadPhase>('idle')
  const [fileCount, setFileCount] = useState(1)
  const [active, setActive] = useState(false)

  const percentRef = useRef(0)
  const phaseRef = useRef<ExamUploadPhase>('idle')
  const mountedRef = useRef(true)
  const generationRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const rafRef = useRef<number | null>(null)
  const intervalRef = useRef<number | null>(null)
  const holdRef = useRef<number | null>(null)
  const completeSettleRef = useRef<((ok: boolean) => void) | null>(null)

  const clearMotion = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (intervalRef.current != null) {
      window.clearInterval(intervalRef.current)
      intervalRef.current = null
    }
    if (holdRef.current != null) {
      window.clearTimeout(holdRef.current)
      holdRef.current = null
    }
  }, [])

  const settleComplete = useCallback((ok: boolean) => {
    const settle = completeSettleRef.current
    completeSettleRef.current = null
    settle?.(ok)
  }, [])

  const setPercentSafe = useCallback((value: number) => {
    percentRef.current = value
    if (mountedRef.current) setPercent(value)
  }, [])

  const stopMotionAndRequest = useCallback((abort: boolean) => {
    clearMotion()
    const controller = abortRef.current
    abortRef.current = null
    if (abort) controller?.abort()
  }, [clearMotion])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      generationRef.current += 1
      clearMotion()
      abortRef.current?.abort()
      abortRef.current = null
      settleComplete(false)
    }
  }, [clearMotion, settleComplete])

  const begin = useCallback((count: number): ExamUploadRun => {
    generationRef.current += 1
    const id = generationRef.current
    settleComplete(false)
    stopMotionAndRequest(true)

    const controller = new AbortController()
    abortRef.current = controller
    phaseRef.current = 'uploading'
    setPercentSafe(0)
    setFileCount(Math.max(1, count))
    setActive(true)
    setPhase('uploading')

    return {
      signal: controller.signal,
      isCurrent: () => generationRef.current === id,
    }
  }, [setPercentSafe, settleComplete, stopMotionAndRequest])

  const startAnalysis = useCallback(() => {
    if (phaseRef.current !== 'uploading') return
    phaseRef.current = 'analyzing'
    if (mountedRef.current) setPhase('analyzing')
    const startedAt = performance.now()
    clearMotion()
    setPercentSafe(analysisPhasePercent(0))
    intervalRef.current = window.setInterval(() => {
      if (phaseRef.current !== 'analyzing') return
      setPercentSafe(analysisPhasePercent(performance.now() - startedAt))
    }, 100)
  }, [clearMotion, setPercentSafe])

  const onUploadProgress = useCallback((fraction: number) => {
    if (phaseRef.current !== 'uploading') return
    if (fraction >= 1) {
      startAnalysis()
      return
    }
    setPercentSafe(uploadTransferPercent(fraction))
  }, [setPercentSafe, startAnalysis])

  const complete = useCallback(() => {
    return new Promise<boolean>((resolve) => {
      if (phaseRef.current !== 'uploading' && phaseRef.current !== 'analyzing') {
        resolve(false)
        return
      }
      completeSettleRef.current = resolve
      phaseRef.current = 'done'
      if (mountedRef.current) setPhase('done')
      // The response has arrived; drop the abort handle so a later reset
      // does not touch the finished request.
      abortRef.current = null
      clearMotion()
      const from = percentRef.current
      const startedAt = performance.now()
      const tick = (now: number) => {
        if (phaseRef.current !== 'done') return
        const t = Math.min(1, (now - startedAt) / COMPLETE_MS)
        const eased = 1 - Math.pow(1 - t, 3)
        setPercentSafe(from + (100 - from) * eased)
        if (t < 1) {
          rafRef.current = requestAnimationFrame(tick)
          return
        }
        holdRef.current = window.setTimeout(() => {
          holdRef.current = null
          settleComplete(true)
        }, COMPLETE_HOLD_MS)
      }
      rafRef.current = requestAnimationFrame(tick)
    })
  }, [clearMotion, setPercentSafe, settleComplete])

  const fail = useCallback(() => {
    stopMotionAndRequest(false)
    phaseRef.current = 'idle'
    setPercentSafe(0)
    if (mountedRef.current) {
      setActive(false)
      setPhase('idle')
    }
    settleComplete(false)
  }, [setPercentSafe, settleComplete, stopMotionAndRequest])

  const cancel = useCallback(() => {
    generationRef.current += 1
    stopMotionAndRequest(true)
    phaseRef.current = 'idle'
    setPercentSafe(0)
    if (mountedRef.current) {
      setActive(false)
      setPhase('idle')
      setFileCount(1)
    }
    settleComplete(false)
  }, [setPercentSafe, settleComplete, stopMotionAndRequest])

  const stage = stageMessage(percent, fileCount, phase)

  return {
    percent,
    phase,
    fileCount,
    active,
    stage,
    begin,
    onUploadProgress,
    complete,
    fail,
    cancel,
  }
}
