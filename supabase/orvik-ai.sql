-- Contador diario para que nadie gaste tu saldo de IA sin límite.
create table if not exists public.orvik_ai_use (day date primary key, n int not null default 0);
alter table public.orvik_ai_use enable row level security; -- sin políticas: solo el servidor puede tocarla

create or replace function public.orvik_ai_bump() returns int
language sql security definer set search_path = public as $$
  insert into public.orvik_ai_use(day, n) values (current_date, 1)
  on conflict (day) do update set n = public.orvik_ai_use.n + 1
  returning n;
$$;
revoke execute on function public.orvik_ai_bump() from public, anon, authenticated;
