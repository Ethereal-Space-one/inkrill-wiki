import { csvText, jsonText, type Row, type Sheet } from './model'

// Generate the file locally from the same validated snapshot the user sees.
// JSON is a full portable copy. CSV follows the active view across pages.
export function downloadSheet(sheet: Sheet, rows?: Row[], viewName?: string) {
  const csv = rows !== undefined
  const text = csv ? csvText(sheet, rows) : jsonText(sheet)
  download(text, sheet.title, csv, viewName)
}

// Recovery only: keep even unfinished values if a concurrent edit or a
// permission change prevents saving. Never encode this as a publishable sheet.
export function downloadUnfinished(sheet: Sheet) {
  download(
    JSON.stringify({ draft: true, sheet }, null, 2),
    'draft-' + sheet.title,
    false,
  )
}

export function downloadDraft(text: string) {
  download(text, 'table-draft', false)
}

function download(text: string, name: string, csv: boolean, viewName?: string) {
  const blob = new Blob([text], {
    type: csv ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  try {
    const a = document.createElement('a')
    const title = Array.from([name, viewName].filter(Boolean).join(' - '))
      .slice(0, 72)
      .join('')
    a.download =
      title.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_') + (csv ? '.csv' : '.json')
    a.href = url
    document.body.appendChild(a)
    try {
      a.click()
    } finally {
      a.remove()
    }
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
}
