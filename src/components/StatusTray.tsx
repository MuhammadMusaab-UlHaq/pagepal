import { UNREACHABLE_MESSAGE } from '../api.ts'
import { useApiReachability } from '../apiReachability.ts'

export function StatusTray() {
  const reachability = useApiReachability()
  if (reachability !== 'unreachable') return null
  return (
    <div className="status-tray" role="status" aria-live="polite">
      <strong>PagePal on this laptop isn't responding</strong>
      <span>{UNREACHABLE_MESSAGE}</span>
    </div>
  )
}
