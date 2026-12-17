import { beforeEach, describe, expect, it } from 'vitest'
import { getApiReachability, setApiReachability } from './apiReachability.ts'

beforeEach(() => setApiReachability('unknown'))

describe('API reachability', () => {
  it('tracks the most recent server response state', () => {
    expect(getApiReachability()).toBe('unknown')
    setApiReachability('unreachable')
    expect(getApiReachability()).toBe('unreachable')
    setApiReachability('reachable')
    expect(getApiReachability()).toBe('reachable')
  })
})
