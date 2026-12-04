import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { mockSupabase, submitLogin } from './admin-session'

const cityId = '10000000-0000-4000-8000-000000000031'
const categoryId = '20000000-0000-4000-8000-000000000031'
const marketId = '30000000-0000-4000-8000-000000000031'
const updatedAt = '2026-12-03T12:00:00.000Z'

type Fixture = Record<string, unknown> & { id: string; name: string; slug: string; active: boolean; deleted_at: string | null }
type History = { id: string; action: string; created_at: string; changed_fields: string[] }

function fixture(id: string, name: string, slug: string, extra: Record<string, unknown> = {}): Fixture {
  return { id, name, slug, updated_at: updatedAt, active: true, deleted_at: null, ...extra }
}

async function mockCatalog(page: Page, role: 'owner' | 'editor') {
  const cities = [
    fixture(cityId, 'São José', 'sao-jose', { state: 'SP', is_default: false }),
    fixture('10000000-0000-4000-8000-000000000032', 'Maceió', 'maceio', { state: 'AL', is_default: false }),
  ]
  const categories = [fixture(categoryId, 'Açougues', 'acougues', { sort_order: 1 })]
  const markets: Fixture[] = []
  const history: History[] = []
  const writes: { table: string; values: Record<string, unknown>; params: URLSearchParams }[] = []
  await mockSupabase(page, role)

  await page.route(/https:\/\/encarte-test\.supabase\.co\/rest\/v1\/(?:cities|categories|supermarkets|rpc\/(?:set_default_city|supermarket_history))(?:\?|$)/, async route => {
    const request = route.request()
    const url = new URL(request.url())
    const table = url.pathname.split('/').at(-1)
    const method = request.method()
    const headers: Record<string, string> = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
      'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? '*',
      'access-control-expose-headers': 'Content-Range',
    }
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers })
      return
    }

    if (table === 'set_default_city') {
      const { target_city_id } = request.postDataJSON()
      for (const city of cities) city.is_default = city.id === target_city_id
      await route.fulfill({ json: true, headers })
      return
    }

    if (table === 'supermarket_history') {
      await route.fulfill({ json: history, headers })
      return
    }

    const records = table === 'cities' ? cities : table === 'categories' ? categories : markets
    if (method === 'POST' || method === 'PATCH') {
      const values = request.postDataJSON() as Record<string, unknown>
      writes.push({ table: table ?? '', values, params: url.searchParams })
      if (method === 'POST') {
        const id = table === 'supermarkets' ? marketId : crypto.randomUUID()
        records.push(fixture(id, String(values.name), String(values.slug), { ...values, plan_id: null }))
        if (table === 'supermarkets') history.unshift({ id, action: 'insert', created_at: updatedAt, changed_fields: [] })
        await route.fulfill({ status: 201, headers })
        return
      }
      const id = url.searchParams.get('id')?.replace('eq.', '')
      const record = records.find(item => item.id === id)
      if (record) Object.assign(record, values)
      if (table === 'supermarkets') {
        history.unshift({
          id: crypto.randomUUID(),
          action: values.deleted_at ? 'archive' : values.active === false ? 'deactivate' : 'update',
          created_at: updatedAt,
          changed_fields: values.name ? ['name'] : ['active'],
        })
      }
      await route.fulfill({ json: record ? [{ id }] : [], headers })
      return
    }

    const term = url.searchParams.get('search_name')?.replace(/^ilike\.%|%$/g, '')
    const active = url.searchParams.get('active')
    const deleted = url.searchParams.get('deleted_at')
    const city = url.searchParams.get('city_id')
    const category = url.searchParams.get('category_id')
    const filtered = records.filter(record => {
      const normalized = record.name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
      return (!term || normalized.includes(term)) &&
        (!active || record.active === (active === 'eq.true')) &&
        (!deleted || Boolean(record.deleted_at) === (deleted === 'not.is.null')) &&
        (!city || city === `eq.${record.city_id}`) &&
        (!category || category === `eq.${record.category_id}`)
    })
    const start = Number(url.searchParams.get('offset') ?? 0)
    const limit = Number(url.searchParams.get('limit') ?? 15)
    const sliced = filtered.slice(start, start + limit)
    headers['content-range'] = sliced.length ? `${start}-${start + sliced.length - 1}/${filtered.length}` : `*/${filtered.length}`
    await route.fulfill({ json: sliced, headers })
  })
  return { writes, categories }
}

async function signIn(page: Page) {
  await page.goto('/admin/login')
  await submitLogin(page)
  await expect(page.getByRole('heading', { name: 'Painel administrativo' })).toBeVisible()
}

test('lets an owner manage the default city and paginate categories', async ({ page }) => {
  const { categories } = await mockCatalog(page, 'owner')
  for (let n = 2; n <= 16; n++) categories.push(fixture(crypto.randomUUID(), `Categoria ${n}`, `categoria-${n}`, { sort_order: n }))
  await signIn(page)
  await page.getByRole('link', { name: 'Cidades' }).click()
  const city = page.getByRole('row', { name: /São José/ })
  await city.getByRole('button', { name: 'Definir como padrão' }).click()
  await expect(city.getByText('Cidade padrão', { exact: true })).toBeVisible()
  await city.getByRole('button', { name: 'Remover padrão' }).click()
  await expect(city.getByRole('button', { name: 'Definir como padrão' })).toBeVisible()

  await page.getByRole('link', { name: 'Categorias' }).click()
  await page.getByRole('button', { name: 'Próxima' }).click()
  await expect(page.getByRole('rowheader', { name: /Categoria 16/ })).toBeVisible()
  await page.getByRole('searchbox', { name: 'Nome' }).fill('AÇOU')
  await page.getByRole('button', { name: 'Buscar' }).click()
  await expect(page.getByRole('rowheader', { name: /Açougues/ })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: /Categoria 16/ })).toHaveCount(0)

  await page.getByRole('button', { name: 'Nova categoria' }).click()
  const editor = page.getByRole('dialog')
  await editor.getByLabel('Nome').fill('Feiras')
  await editor.getByLabel('Ordem').fill('17')
  await editor.getByRole('button', { name: 'Salvar' }).click()
  await expect(page.getByText('Cadastro salvo.')).toBeVisible()
  expect(categories.at(-1)?.slug).toBe('feiras')
})

test('lets an editor create, edit, disable and archive a supermarket and read scoped history', async ({ page }) => {
  const { writes } = await mockCatalog(page, 'editor')
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await expect(page.getByRole('link', { name: 'Cidades' })).toHaveCount(0)
  await page.goto('/admin/cidades')
  await expect(page.getByRole('heading', { name: 'Acesso restrito' })).toBeVisible()
  await page.getByText('Menu', { exact: true }).click()
  await page.getByRole('link', { name: 'Supermercados' }).click()

  await page.getByRole('button', { name: 'Novo supermercado' }).click()
  const editor = page.getByRole('dialog')
  await editor.getByLabel('Nome', { exact: true }).fill('Mercadão')
  await editor.getByRole('combobox', { name: 'Cidade', exact: true }).selectOption(cityId)
  await editor.getByRole('combobox', { name: 'Categoria', exact: true }).selectOption(categoryId)
  await editor.getByLabel('Telefone', { exact: true }).fill('11 5555-1234')
  await editor.getByLabel('Instagram', { exact: true }).fill('https://www.instagram.com/mercadao/')
  await editor.getByRole('button', { name: 'Salvar' }).click()
  await expect(page.getByText('Cadastro salvo.')).toBeVisible()
  expect(writes[0]).toMatchObject({
    table: 'supermarkets',
    values: { city_id: cityId, category_id: categoryId, slug: 'mercadao', social_links: { instagram: 'https://www.instagram.com/mercadao/' } },
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

  await page.getByRole('button', { name: 'Detalhes' }).click()
  await expect(editor.getByText('11 5555-1234')).toBeVisible()
  await expect(editor.getByText('Plano comercial')).toHaveCount(0)
  await editor.getByRole('button', { name: 'Fechar' }).click()
  await expect(page.getByRole('button', { name: 'Detalhes' })).toBeFocused()

  await page.getByRole('button', { name: 'Editar' }).click()
  await editor.getByLabel('Nome', { exact: true }).fill('Mercadão Centro')
  await editor.getByRole('button', { name: 'Salvar' }).click()
  await expect(page.getByRole('rowheader', { name: /Mercadão Centro/ })).toBeVisible()
  expect(writes.at(-1)?.params.get('updated_at')).toBe(`eq.${updatedAt}`)

  await page.getByRole('button', { name: 'Desativar' }).click()
  await editor.getByRole('button', { name: 'Confirmar' }).click()
  await expect(page.getByText('Inativo', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Excluir' }).click()
  await editor.getByRole('button', { name: 'Excluir' }).click()
  await expect(page.getByText('Cadastro arquivado.')).toBeVisible()
  await page.getByRole('combobox', { name: 'Situação', exact: true }).selectOption('archived')
  await expect(page.getByText('Arquivado', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Histórico' }).click()
  await expect(editor.getByText('Supermercado arquivado')).toBeVisible()
})

