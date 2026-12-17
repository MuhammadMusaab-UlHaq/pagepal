import { MAX_CHAT_QUESTION_CHARS } from '../limits.ts'

export function selectionQuestionPrefix(selection: string): string {
  const prefix = 'About “'
  const suffix = '”: '
  const contentLimit = Math.max(0, MAX_CHAT_QUESTION_CHARS - prefix.length - suffix.length)
  const trimmed = selection.trim()
  const content =
    trimmed.length > contentLimit
      ? `${trimmed.slice(0, Math.max(0, contentLimit - 1)).trimEnd()}…`
      : trimmed
  return `${prefix}${content}${suffix}`.slice(0, MAX_CHAT_QUESTION_CHARS)
}
