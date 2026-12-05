export function titleFromFilename(filename: string) {
  const title = filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')
    .replace(/\b(?:p[áa]g(?:ina)?\.?\s*\d+)\b/gi, '').replace(/\s*\(\d+\)\s*$/, '').replace(/\s+/g, ' ').trim()
  if (!title || /^(?:encarte|imagem|foto|scan|documento|img|dsc|flyer|file|pag|pdf)?\s*(?:[\d(). ]+)?$/i.test(title)) return ''
  if (/\bflv\b/i.test(title)) return 'Feira de hortifruti'
  if (/\bsemanal\b/i.test(title) && !/\b(?:ofertas|encarte)\b/i.test(title)) return 'Ofertas da semana'
  return (title[0].toLocaleUpperCase('pt-BR') + title.slice(1)).slice(0, 160)
}
