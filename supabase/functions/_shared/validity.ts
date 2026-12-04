export type Validity = { valid_from: string | null; valid_until: string | null; confidence: number; evidence: string }
const day = 86400000
const months = 'janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro'.split(' ')
const weekdays = 'domingo segunda terca quarta quinta sexta sabado'.split(' ')
const spTime = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function saoPauloDay(date = new Date()) {
  const parts = spTime.formatToParts(date)
  return ['year', 'month', 'day'].map(name => parts.find(part => part.type === name)?.value).join('-')
}
function iso(date: Date) { return date.toISOString().slice(0, 10) }
export function addDays(value: string, count: number) { return iso(new Date(Date.parse(value) + count * day)) }
function calendarDate(date: string) { return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && iso(new Date(date)) === date }

export function validityInRange(result: Validity, today: string, maxDays: number) {
  const { valid_from: from, valid_until: until } = result
  if (!until || !calendarDate(until) || until < today) return false
  const start = from ?? today
  return calendarDate(start) && start <= addDays(today, 60) &&
    until >= start && Date.parse(until) - Date.parse(start) < maxDays * day
}

function inferredDate(d: string, m: string, y: string | undefined, today: string) {
  const explicit = y && Number(y)
  const currentYear = Number(today.slice(0, 4))
  const year = explicit ? (explicit < 100 ? 2000 + explicit : explicit) : currentYear
  const suffix = `-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
  const value = year + suffix
  if (!calendarDate(value)) return null
  if (explicit) return value
  const threshold = new Date(today)
  threshold.setUTCMonth(threshold.getUTCMonth() - 6)
  return value < iso(threshold) && calendarDate(year + 1 + suffix) ? year + 1 + suffix : value
}

export function parseFlyerValidity(text: string, today: string, maxDays = 45, allowExpired = false): Validity | null {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  for (let index = 0; index < lines.length; index++) {
    const evidence = lines[index].slice(0, 180)
    const line = evidence.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    if (!/\b(?:valid\w*|ofertas?|promoc\w*|periodo|ate|vigen\w*)\b/.test(line)) continue
    const extra = lines[index + 1]?.slice(0, 100) ?? ''
    const normalizedExtra = extra.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    const joined = `${line} ${normalizedExtra}`
    const range = /\b(\d{1,2})(?:\/(\d{1,2})(?:\/(\d{4}|\d{2}))?)?\s*(?:a|ate|[-–]|ao)\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/.exec(joined)
    const single = /(?:ate|valid[oa]\s*(?:em|dia)|validade\s*[:-]?)\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/.exec(joined)
    const written = /\b(\d{1,2}) de (janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?: de (\d{4}))?\b/.exec(joined)
    const weekday = /\b(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:-feira)?\s+(?:a|ate)\s+(domingo|segunda|terca|quarta|quinta|sexta|sabado)\b/.exec(joined)
    let candidate: Validity | null = null
    if (range) {
      const end = inferredDate(range[4], range[5], range[6], today)
      if (!end) continue
      const endYear = Number(end.slice(0, 4))
      const startMonth = range[2] ?? (Number(range[1]) > Number(range[4])
        ? String(Number(range[5]) === 1 ? 12 : Number(range[5]) - 1) : range[5])
      const startYear = endYear - (Number(startMonth) > Number(range[5]) ? 1 : 0)
      const start = inferredDate(range[1], startMonth, range[3] ?? String(startYear), today)
      if (start) candidate = { valid_from: start, valid_until: end, confidence: 0.82, evidence }
    } else if (single || written) {
      const found = single ?? written!
      const end = inferredDate(found[1], single ? found[2] : String(months.indexOf(found[2]) + 1), found[3], today)
      if (end) candidate = { valid_from: null, valid_until: end, confidence: 0.72, evidence }
    } else if (weekday) {
      const todayIndex = new Date(today).getUTCDay()
      const startIndex = weekdays.indexOf(weekday[1])
      const endIndex = weekdays.indexOf(weekday[2])
      const start = addDays(today, (startIndex - todayIndex + 7) % 7)
      candidate = { valid_from: start, valid_until: addDays(start, (endIndex - startIndex + 7) % 7), confidence: 0.45, evidence }
    }
    if (candidate && validityInRange(candidate, allowExpired && candidate.valid_until && candidate.valid_until < today ? candidate.valid_until : today, maxDays)) return candidate
  }
  return null
}
