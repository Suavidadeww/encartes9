export function cityCatalogCopy({ name, state }: { name: string; state: string }) {
  const place = `${name}, ${state}`
  return {
    title: `Encartes e ofertas de supermercados em ${place}`,
    heading: `Encartes de supermercados em ${place}`,
    description: `Veja os encartes vigentes e as ofertas de supermercados em ${place}. Abra os folhetos e confira a validade das promoções antes de comprar.`,
  }
}
