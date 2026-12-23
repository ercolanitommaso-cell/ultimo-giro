-- Notifiche push e sfide che partono dal server. Si applica dopo festa.sql.
alter table public.festa_rooms add column pool jsonb;
alter table public.festa_tokens add column pin text, add column pin_at timestamptz;
create table public.festa_push (
  code text not null, pid text not null,
  endpoint text not null, p256dh text not null, auth text not null,
  primary key (code, pid),
  foreign key (code, pid) references public.festa_tokens(code, pid) on delete cascade
);
-- Una riga sola: segreto tra database e funzione, e chiavi VAPID (le genera la funzione).
create table public.festa_push_keys (
  id int primary key default 1 check (id = 1),
  secret text not null default gen_random_uuid()::text || gen_random_uuid()::text,
  pub text, priv text
);
insert into public.festa_push_keys default values;
alter table public.festa_push enable row level security;
alter table public.festa_push_keys enable row level security;
revoke all on public.festa_push, public.festa_push_keys from anon, authenticated;
grant select, delete on public.festa_push to service_role;
grant select, update on public.festa_push_keys to service_role;

create or replace function public.festa__save(r public.festa_rooms) returns void
language sql security definer set search_path = '' as $$
  update public.festa_rooms set v = r.v + 1, seq = r.seq, host = r.host, players = r.players,
    board = r.board, bv = r.bv, inf = r.inf, deck = r.deck, aperta = r.aperta, carte = r.carte, pool = r.pool, updated_at = now() where code = r.code;
$$;

-- Manda un avviso. Se qualcosa va storto il gioco continua lo stesso.
create function public.festa__notify(p_code text, p_pids text[], p_kind text) returns void
language plpgsql security definer set search_path = '' as $$
declare s text;
begin
  if not exists (select 1 from public.festa_push where code = p_code and pid = any(p_pids)) then return; end if;
  if (select count(*) from public.festa_limits where k = 'n' || p_code and at > now() - interval '10 minutes') >= 60 then return; end if;
  insert into public.festa_limits(k) values ('n' || p_code);
  select secret into s from public.festa_push_keys;
  perform net.http_post(url := 'https://jclxzmzdhppwyeaiktxb.supabase.co/functions/v1/festa-push',
    body := jsonb_build_object('code', p_code, 'pids', p_pids, 'kind', p_kind),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-festa-secret', s));
exception when others then null;
end $$;

create function public.festa__phones(r public.festa_rooms) returns text[]
language sql security definer set search_path = '' as $$
  select coalesce(array_agg(p->>'id'), '{}') from jsonb_array_elements(r.players) p where (p->>'ph')::boolean $$;

create function public.festa__start(r public.festa_rooms, p_k text, p_i int) returns public.festa_rooms
language plpgsql security definer set search_path = '' as $$
declare k text := p_k; i int := p_i; ex text[] := '{}'; t numeric := extract(epoch from now()); d int := 180;
begin
  if k = 'riflessi' then
    -- solo chi ha il gioco aperto adesso; se sono meno di due si gioca al patto
    select coalesce(array_agg(pid), '{}') into ex from public.festa_tokens where code = r.code and seen < now() - interval '30 seconds';
    if cardinality(public.festa__phones(r)) - cardinality(ex) < 2 then k := 'patto'; i := 0; ex := '{}'; else d := 25; end if;
  end if;
  r.seq := r.seq + 1;
  r.inf := r.inf || jsonb_build_object('round', jsonb_build_object('id', r.seq, 'k', k, 'i', i, 'ph', 1, 'dur', d, 'ex', to_jsonb(ex),
    'go', t + 7 + random() * 5, 'end', t + d),
    'used', case when jsonb_array_length(r.inf->'used') < 300 then r.inf->'used' else '[]' end || to_jsonb(k || i));
  if k <> 'riflessi' then perform public.festa__notify(r.code, public.festa__phones(r), 'sfida'); end if;
  return r;
end $$;

create or replace function public.festa__close(r public.festa_rooms) returns public.festa_rooms
language plpgsql security definer set search_path = '' as $$
declare q jsonb := r.inf->'round'; k text := q->>'k'; i int := (q->>'id')::int; f int := (q->>'ph')::int; res jsonb; pick record; si int; no int;
begin
  if k = 'autore' and f = 1 then
    select a.pid, a.val->>'t' as t into pick from public.festa_answers a where a.code = r.code and a.rid = i and a.phase = 1 order by random() limit 1;
    if pick.pid is not null then
      -- fase 2: tutti vedono la frase; l'autore resta segreto in una risposta di fase 0
      insert into public.festa_answers values (r.code, i, 0, pick.pid, '{}');
      r.inf := jsonb_set(r.inf, '{round}', q || jsonb_build_object('ph', 2, 'said', pick.t, 'dur', 120, 'end', extract(epoch from now()) + 120));
      perform public.festa__notify(r.code, public.festa__phones(r), 'indovina');
      return r;
    end if;
    res := '{}';
  elsif k = 'autore' then
    select jsonb_build_object('author', (select pid from public.festa_answers where code = r.code and rid = i and phase = 0),
      'votes', coalesce(jsonb_object_agg(pid, val->>'p'), '{}')) into res from public.festa_answers where code = r.code and rid = i and phase = 2;
  elsif k = 'punta' then
    select jsonb_build_object('n', coalesce(jsonb_object_agg(p, c), '{}')) into res from
      (select val->>'p' p, count(*) c from public.festa_answers where code = r.code and rid = i group by 1) z;
  elsif k = 'quanti' then
    select jsonb_build_object('yes', count(*) filter (where (val->>'y')::boolean), 'tot', count(*), 'g', coalesce(jsonb_object_agg(pid, (val->>'g')::int), '{}'))
      into res from public.festa_answers where code = r.code and rid = i;
  elsif k = 'patto' then
    select jsonb_build_object('a', coalesce(jsonb_object_agg(pid, (val->>'f')::boolean), '{}')) into res from public.festa_answers where code = r.code and rid = i;
  elsif k = 'riflessi' then
    select jsonb_build_object('ms', coalesce(jsonb_object_agg(pid, (val->>'ms')::int), '{}')) into res from public.festa_answers where code = r.code and rid = i;
  elsif k = 'giuria' then
    select count(*) filter (where (val->>'ok')::boolean), count(*) filter (where not (val->>'ok')::boolean) into si, no
      from public.festa_answers where code = r.code and rid = i;
    res := jsonb_build_object('si', si, 'no', no);
    if no > si then
      r := public.festa__pts(r, q->'ev'->>'by', -2);
      update public.festa_missions set status = 'bocciata' where id = (q->'ev'->>'m')::bigint;
    end if;
  end if;
  delete from public.festa_answers where code = r.code and rid = i;
  r.inf := jsonb_set(jsonb_set(r.inf, '{round}', 'null'), '{last}', (q - 'ex') || jsonb_build_object('res', res));
  if k <> 'giuria' then
    r.inf := jsonb_set(r.inf, '{next}', to_jsonb(extract(epoch from now()) + (r.inf->>'every')::int * 60));
  end if;
  return r;
end $$;

create or replace function public.festa_round(p_code text, p_pid text, p_token text, p_k text, p_i int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token);
begin
  if p_k not in ('punta', 'quanti', 'patto', 'riflessi', 'autore') or p_i not between 0 and 199 then raise exception 'Round sconosciuto'; end if;
  if r.inf->>'st' = 'on' and jsonb_typeof(r.inf->'round') is distinct from 'object'
     and (r.host = p_pid or extract(epoch from now()) >= (r.inf->>'next')::numeric) then
    r := public.festa__start(r, p_k, p_i); perform public.festa__save(r);
  end if;
  return public.festa_get(p_code, p_pid, p_token);
end $$;

-- Chi ha il comando chiude il round senza aspettare chi manca.
create function public.festa_stop(p_code text, p_pid text, p_token text, p_rid int, p_ph int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token);
begin
  if r.host <> p_pid then raise exception 'Può farlo solo chi ha creato la lobby'; end if;
  if jsonb_typeof(r.inf->'round') = 'object' and (r.inf->'round'->>'id')::int = p_rid and (r.inf->'round'->>'ph')::int = p_ph then
    r := public.festa__close(r); perform public.festa__save(r);
  end if;
  return public.festa_get(p_code, p_pid, p_token);
end $$;

drop function public.festa_inf_start(text, text, text, int, int, int[]);
create function public.festa_inf_start(p_code text, p_pid text, p_token text, p_lvl int, p_every int, p_deck int[], p_pool jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token); p jsonb; k int;
begin
  if r.host <> p_pid then raise exception 'Può farlo solo chi ha creato la lobby'; end if;
  if (select count(*) from jsonb_array_elements(r.players) x where (x->>'ph')::boolean) < 3 then raise exception 'Servono almeno 3 telefoni collegati'; end if;
  if coalesce(cardinality(p_deck), 0) not between 5 and 500 then raise exception 'Mazzo non valido'; end if;
  if p_pool is not null and (jsonb_typeof(p_pool) <> 'object' or length(p_pool::text) > 4000) then raise exception 'Mazzo non valido'; end if;
  delete from public.festa_missions where code = r.code;
  delete from public.festa_answers where code = r.code;
  r.deck := p_deck; r.pool := p_pool; r.seq := r.seq + 1;
  r.inf := jsonb_build_object('st', 'on', 'g', r.seq, 'lvl', least(3, greatest(1, p_lvl)), 'every', least(60, greatest(3, p_every)), 'pts', '{}'::jsonb, 'log', '[]'::jsonb,
    'acc', '[]'::jsonb, 'round', null, 'last', null, 'used', '[]'::jsonb, 'next', extract(epoch from now()) + 180);
  for p in select x from jsonb_array_elements(r.players) x where (x->>'ph')::boolean loop
    r := public.festa__pts(r, p->>'id', 0);
    for k in 1..3 loop perform public.festa__deal(r, p->>'id'); end loop;
  end loop;
  perform public.festa__save(r); return public.festa_get(p_code, p_pid, p_token);
end $$;

create or replace function public.festa_mission(p_code text, p_pid text, p_token text, p_id bigint, p_what text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token); m record; gratis boolean;
begin
  if p_what not in ('fatta', 'cambio') then raise exception 'Azione sconosciuta'; end if;
  gratis := not exists (select 1 from public.festa_missions where code = r.code and pid = p_pid and status = 'cambio');
  update public.festa_missions set status = p_what where id = p_id and code = r.code and pid = p_pid and status = 'on' returning * into m;
  if m.id is not null and r.inf->>'st' = 'on' then
    if p_what = 'fatta' then
      r := public.festa__pts(r, p_pid, 2);
      r := public.festa__log(r, jsonb_build_object('t', 'fatta', 'by', p_pid, 'who', m.target, 'mid', m.mid, 'm', m.id));
      perform public.festa__notify(r.code, array[m.target], 'fregato');
    else r := public.festa__log(r, jsonb_build_object('t', 'cambio', 'by', p_pid, 'gr', gratis)); end if;
    perform public.festa__deal(r, p_pid); perform public.festa__save(r);
  end if;
  return public.festa_get(p_code, p_pid, p_token);
end $$;

create or replace function public.festa_accuse(p_code text, p_pid text, p_token text, p_who text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token);
begin
  if r.inf->>'st' is distinct from 'on' then raise exception 'La partita non è in corso'; end if;
  if p_who = p_pid or not exists (select 1 from public.festa_tokens where code = r.code and pid = p_who) then raise exception 'Scegli qualcuno col telefono'; end if;
  if exists (select 1 from jsonb_array_elements(r.inf->'acc') a where a->>'by' = p_pid) then raise exception 'Hai già un''accusa in sospeso'; end if;
  r.seq := r.seq + 1;
  r.inf := jsonb_set(r.inf, '{acc}', (r.inf->'acc') || jsonb_build_object('id', r.seq, 'by', p_pid, 'who', p_who));
  perform public.festa__notify(r.code, array[p_who], 'accusa');
  perform public.festa__save(r); return public.festa_get(p_code, p_pid, p_token);
end $$;

create or replace function public.festa_contest(p_code text, p_pid text, p_token text, p_ev int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token); e jsonb;
begin
  select x into e from jsonb_array_elements(r.inf->'log') x where (x->>'id')::int = p_ev and x->>'t' = 'fatta' and x->>'who' = p_pid and x->'cont' is null;
  if e is null or r.inf->>'st' <> 'on' then return public.festa_get(p_code, p_pid, p_token); end if;
  if jsonb_typeof(r.inf->'round') = 'object' then raise exception 'C''è un round in corso: contesta appena finisce'; end if;
  r.seq := r.seq + 1;
  r.inf := jsonb_set(r.inf, '{log}', (select jsonb_agg(case when (x->>'id')::int = p_ev then x || '{"cont":true}' else x end order by o)
    from jsonb_array_elements(r.inf->'log') with ordinality t(x, o)));
  r.inf := jsonb_set(r.inf, '{round}', jsonb_build_object('id', r.seq, 'k', 'giuria', 'ph', 1, 'ev', e, 'ex', jsonb_build_array(e->>'by', e->>'who'),
    'dur', 180, 'end', extract(epoch from now()) + 180));
  perform public.festa__notify(r.code, array_remove(array_remove(public.festa__phones(r), e->>'by'), e->>'who'), 'giuria');
  perform public.festa__save(r); return public.festa_get(p_code, p_pid, p_token);
end $$;

-- Ogni minuto: chiude i round scaduti e fa partire quelli in orario, anche a telefoni bloccati.
-- Si ferma se nessuno apre il gioco da un'ora.
create function public.festa__tick() returns void
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms; t numeric := extract(epoch from now()); pk text; pi int; tutto boolean;
begin
  for r in select * from public.festa_rooms x where x.inf->>'st' = 'on'
      and exists (select 1 from public.festa_tokens k where k.code = x.code and k.seen > now() - interval '60 minutes') for update skip locked loop
    begin
      if jsonb_typeof(r.inf->'round') = 'object' then
        if (r.inf->'round'->>'end')::numeric < t then r := public.festa__close(r); perform public.festa__save(r); end if;
      elsif r.pool is not null and (r.inf->>'next')::numeric <= t then
        pk := null; pi := null;
        foreach tutto in array array[false, true] loop
          if pk is null then
            select z.k into pk from (select distinct e.key k from jsonb_each(r.pool) e, jsonb_array_elements_text(e.value) v
              where e.key in ('punta', 'quanti', 'patto', 'autore') and (tutto or (not r.inf->'used' ? (e.key || v) and e.key is distinct from r.inf->'last'->>'k'))) z order by random() limit 1;
            select v::int into pi from jsonb_array_elements_text(r.pool->pk) v where (tutto or not r.inf->'used' ? (pk || v)) and v::int between 0 and 199 order by random() limit 1;
          end if;
        end loop;
        if pi is not null then r := public.festa__start(r, pk, pi); perform public.festa__save(r); end if;
      end if;
    exception when others then null;
    end;
  end loop;
end $$;

create function public.festa_pushkey() returns text
language sql stable security definer set search_path = '' as $$ select pub from public.festa_push_keys $$;

-- Salva (o toglie, con endpoint nullo) l'indirizzo delle notifiche. Solo servizi push conosciuti.
create function public.festa_sub(p_code text, p_pid text, p_token text, p_endpoint text, p_p256dh text, p_auth text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token);
begin
  delete from public.festa_push where code = r.code and pid = p_pid;
  if p_endpoint is not null then
    if length(p_endpoint) > 1000 or p_endpoint !~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[!-~]+$'
       or p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_=-]{80,100}$' or p_auth is null or p_auth !~ '^[A-Za-z0-9_=-]{16,32}$' then
      raise exception 'Questo browser non supporta le notifiche del gioco'; end if;
    insert into public.festa_push values (r.code, p_pid, p_endpoint, p_p256dh, p_auth);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Passaggio da Safari all'app sulla Home: un codice di 6 cifre, valido 10 minuti e una volta sola.
create function public.festa_move(p_code text, p_pid text, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token); n text;
begin
  n := lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0');
  update public.festa_tokens set pin = public.festa__hash(r.code || n), pin_at = now() where code = r.code and pid = p_pid;
  return jsonb_build_object('pin', n);
end $$;

create function public.festa_claim(p_code text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c text := upper(btrim(left(p_code, 20))); tk text := gen_random_uuid()::text; w text;
begin
  if public.festa__over('j', 30, '10 minutes') or (select count(*) from public.festa_limits where k = 'm' || c and at > now() - interval '10 minutes') >= 20 then
    return '{"errore":"Troppi tentativi: riprova tra 10 minuti"}'; end if;
  update public.festa_tokens set hash = public.festa__hash(tk), pin = null, pin_at = null
    where code = c and pin = public.festa__hash(c || btrim(left(p_pin, 10))) and pin_at > now() - interval '10 minutes' returning pid into w;
  if w is null then
    insert into public.festa_limits(k) values (public.festa__key('j')), ('m' || c);
    return '{"errore":"Codice sbagliato o scaduto"}'; end if;
  return jsonb_build_object('code', c, 'pid', w, 'token', tk);
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure s, p.proname n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'festa\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.s);
    if f.n not like 'festa\_\_%' then execute format('grant execute on function %s to anon', f.s); end if;
  end loop;
end $$;
