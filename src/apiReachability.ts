import { useSyncExternalStore } from 'react'

export type ApiReachability = 'unknown' | 'reachable' | 'unreachable'

let snapshot: ApiReachability = 'unknown'
const listeners = new Set<() => void>()

export function setApiReachability(reachability: ApiReachability): void {
  if (snapshot === reachability) return
  snapshot = reachability
  listeners.forEach((listener) => listener())
}

export function getApiReachability(): ApiReachability {
  return snapshot
}

export function subscribeApiReachability(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useApiReachability(): ApiReachability {
  return useSyncExternalStore(subscribeApiReachability, getApiReachability, getApiReachability)
}
