import { OFFER_NAMES, responseText, TIMELINE_NAMES } from './summaryText.ts'
import type { SessionSummary } from './summarizeSession.ts'

export interface SummaryExportInput {
  sessionId: string
  docName: string | null
  startedAt: number
  endedAt: number | null
  summary: SessionSummary
}

export function summaryExportData(input: SummaryExportInput) {
  const { summary } = input
  return {
    format: 'pagepal-session-summary',
    version: 1,
    document: input.docName ?? 'A document you have since removed',
    session: {
      id: input.sessionId,
      startedAt: new Date(input.startedAt).toISOString(),
      endedAt: input.endedAt === null ? null : new Date(input.endedAt).toISOString(),
    },
    totals: {
      studyingMs: summary.activeMs,
      focusedMs: summary.focusedMs,
      offTrackMs: summary.offTrackMs,
      awayMs: summary.awayMs,
      pausedMs: summary.pausedMs,
      drifts: summary.drifts,
      offers: summary.offers,
      used: summary.used,
      quiz: summary.quiz,
      questionsAsked: summary.chats,
    },
    timeline: summary.timeline.map((segment) => ({
      state: TIMELINE_NAMES[segment.kind],
      from: new Date(segment.from).toISOString(),
      to: new Date(segment.to).toISOString(),
      durationMs: segment.to - segment.from,
    })),
    buddyActivity: summary.buddyLog.map((entry) =>
      entry.type === 'chat'
        ? { at: new Date(entry.at).toISOString(), activity: 'Question asked' }
        : {
            at: new Date(entry.at).toISOString(),
            activity: `Offered ${OFFER_NAMES[entry.kind]}`,
            reason: entry.whyNow,
            response: responseText(entry.response),
            quiz: entry.quiz,
          },
    ),
    rereadMost: summary.rereadMost,
  }
}

export function summaryJson(input: SummaryExportInput): string {
  return JSON.stringify(summaryExportData(input), null, 2)
}

export function csvCell(value: string | number | null): string {
  let text = value === null ? '' : String(value)
  if (/^[\uFEFF\s]*[=+\-@]/.test(text)) text = `'${text}`
  return `"${text.replaceAll('"', '""')}"`
}

export function summaryCsv(input: SummaryExportInput): string {
  const { summary } = input
  const rows: Array<Array<string | number | null>> = [
    ['Section', 'Item', 'Value', 'From', 'To', 'Duration (ms)', 'Details'],
    ['Session', 'Document', input.docName ?? 'A document you have since removed'],
    ['Session', 'ID', input.sessionId],
    ['Session', 'Started', new Date(input.startedAt).toISOString()],
    ['Session', 'Ended', input.endedAt === null ? 'Still open' : new Date(input.endedAt).toISOString()],
    ['Totals', 'Studying (ms)', summary.activeMs],
    ['Totals', 'Focused (ms)', summary.focusedMs],
    ['Totals', 'Drifted or stuck (ms)', summary.offTrackMs],
    ['Totals', 'Away (ms)', summary.awayMs],
    ['Totals', 'Paused (ms)', summary.pausedMs],
    ['Totals', 'Drifts', summary.drifts],
    ['Totals', 'Questions asked', summary.chats],
    ['Timeline', 'State', 'From', 'To', 'Duration (ms)'],
    ...summary.timeline.map((segment) => [
      'Timeline',
      TIMELINE_NAMES[segment.kind],
      '',
      new Date(segment.from).toISOString(),
      new Date(segment.to).toISOString(),
      segment.to - segment.from,
      '',
    ]),
    ['Buddy activity', 'At', 'Activity', '', '', '', 'Details'],
    ...summary.buddyLog.map((entry) =>
      entry.type === 'chat'
        ? ['Buddy activity', new Date(entry.at).toISOString(), 'Question asked', '', '', '', '']
        : [
            'Buddy activity',
            new Date(entry.at).toISOString(),
            `Offered ${OFFER_NAMES[entry.kind]}`,
            '',
            '',
            '',
            `${entry.whyNow.detected}. ${responseText(entry.response)}${entry.quiz ? ` Quiz: ${entry.quiz.correct} of ${entry.quiz.total}.` : ''}`,
          ],
    ),
    ['Reread', 'Paragraph ID', 'Times noticed'],
    ...summary.rereadMost.map(({ paragraphId, times }) => ['Reread', paragraphId, times]),
  ]
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n')
}
