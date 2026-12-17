import { useSyncExternalStore } from 'react'

let focusMode = false
const listeners = new Set<() => void>()

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getSnapshot(): boolean {
  return focusMode
}

export function setFocusMode(next: boolean): void {
  if (focusMode === next) return
  focusMode = next
  for (const listener of listeners) listener()
}

export function resetFocusMode(): void {
  setFocusMode(false)
}

export function useFocusMode(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
