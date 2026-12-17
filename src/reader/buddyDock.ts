export function buddyDockBadgeText(collapsed: boolean, offerOpen: boolean): string | null {
  return collapsed && offerOpen ? 'Suggestion waiting' : null
}
