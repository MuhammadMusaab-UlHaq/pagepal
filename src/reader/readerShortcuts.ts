export interface ReaderShortcutTarget {
  tagName?: string
  isContentEditable?: boolean
  contentEditable?: string
}

export interface ReaderShortcutEventLike {
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  repeat?: boolean
  target?: ReaderShortcutTarget | null
}

export function isReaderShortcutAllowed(event: ReaderShortcutEventLike): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return false
  const target = event.target
  if (!target) return true
  const tagName = target.tagName?.toUpperCase()
  return (
    tagName !== 'INPUT' &&
    tagName !== 'TEXTAREA' &&
    tagName !== 'SELECT' &&
    target.isContentEditable !== true &&
    target.contentEditable !== 'true'
  )
}
