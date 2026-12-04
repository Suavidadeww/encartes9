function csvCell(input: string) {
  const value = /^(?:[\s\uFEFF]*[=+\-@]|[\t\r\n])/.test(input) ? "'" + input : input
  return '"' + value.replaceAll('"', '""') + '"'
}

export function encodeCsv(rows: (string | number)[][]) {
  return '\uFEFF' + rows.map(row => row.map(value => csvCell(String(value))).join(';')).join('\r\n') + '\r\n'
}

export function downloadCsv(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

