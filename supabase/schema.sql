-- Схема «Мой бюджет». Выполнить один раз в Supabase: SQL Editor → New query → Run.
-- Каждый пользователь видит только свои данные (Row Level Security).
-- Суммы хранятся в тиынах (целое число), чтобы не было ошибок округления.

-- Бюджет месяца: одна строка на пользователя
create table if not exists public.profiles (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  monthly_budget_minor bigint not null default 0 check (monthly_budget_minor >= 0),
  created_at     timestamptz not null default now()
);

-- Категории с лимитом на месяц (0 — без лимита)
create table if not exists public.categories (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name           text not null check (char_length(name) between 1 and 40),
  monthly_limit_minor bigint not null default 0 check (monthly_limit_minor >= 0),
  sort_order     int not null default 0,
  unique (user_id, name)
);

-- Операции
create table if not exists public.transactions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category_id    uuid references public.categories (id) on delete set null,
  kind           text not null check (kind in ('expense', 'income')),
  amount_minor   bigint not null check (amount_minor > 0),
  occurred_on    date not null default current_date,
  note           text check (note is null or char_length(note) <= 120),
  created_at     timestamptz not null default now()
);

create index if not exists transactions_user_date_idx
  on public.transactions (user_id, occurred_on desc);

-- Права для вошедших пользователей. В новых проектах Supabase таблицы, созданные
-- через SQL, не получают их автоматически, и тогда запросы заканчиваются ошибкой 403.
-- Анонимным посетителям доступ не выдаём.
grant usage on schema public to authenticated;
grant select, insert, update, delete
  on public.profiles, public.categories, public.transactions
  to authenticated;

-- Защита данных: пользователь работает только со своими строками
alter table public.profiles     enable row level security;
alter table public.categories   enable row level security;
alter table public.transactions enable row level security;

drop policy if exists "own profile"      on public.profiles;
drop policy if exists "own categories"   on public.categories;
drop policy if exists "own transactions" on public.transactions;

create policy "own profile" on public.profiles
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "own categories" on public.categories
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Операцию можно привязать только к своей категории
create policy "own transactions" on public.transactions
  for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and (category_id is null or exists (
      select 1 from public.categories c
      where c.id = category_id and c.user_id = auth.uid()
    ))
  );

-- При регистрации создаём профиль и стандартные категории
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id) values (new.id);

  insert into public.categories (user_id, name, monthly_limit_minor, sort_order) values
    (new.id, 'Продукты',  0, 1),
    (new.id, 'Дом и ЖКХ', 0, 2),
    (new.id, 'Транспорт', 0, 3),
    (new.id, 'Кафе',      0, 4),
    (new.id, 'Одежда',    0, 5),
    (new.id, 'Отдых',     0, 6),
    (new.id, 'Здоровье',  0, 7),
    (new.id, 'Другое',    0, 8);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
