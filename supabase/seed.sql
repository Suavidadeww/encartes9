-- Development categories only. No sample flyering data, users, or credentials.
insert into public.categories (name, slug, sort_order) values
  ('Supermercados', 'supermercados', 1),
  ('Atacarejos', 'atacarejos', 2),
  ('Mercados', 'mercados', 3),
  ('Hortifruti', 'hortifruti', 4),
  ('Açougues', 'acougues', 5)
on conflict (slug) do nothing;
