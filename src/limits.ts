// Limits that the browser and the server both check. The server imports this file at runtime and Node
// only strips the types, so it may hold only erasable TypeScript and no DOM or Node APIs.

export const MAX_PDF_MB = 50
export const MAX_PDF_BYTES = MAX_PDF_MB * 1024 * 1024
export const MAX_DOC_NAME_CHARS = 200
export const USERNAME_PATTERN = /^[A-Za-z0-9._-]{2,32}$/
export const PASSWORD_MIN_CHARS = 8
export const PASSWORD_MAX_CHARS = 128
export const ZOOM_MIN = 0.5 // 50%
export const ZOOM_MAX = 4   // 400%
export const MAX_SESSION_EVENTS_PER_REQUEST = 200
export const MAX_EVENT_TEXT_CHARS = 300        // a state's reason, and each line of an offer's "why now"
export const MAX_INTERVENTION_PARAGRAPHS = 50
export const MAX_CHAT_QUESTION_CHARS = 500   // a chat question to the buddy; the browser's input stops here too
