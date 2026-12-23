-- Ultimo Giro: lobby a codice, tabellone condiviso, missioni segrete.
-- Le tabelle non sono leggibili dal sito: si passa solo dalle funzioni festa_*.
create table public.festa_rooms (
  code text primary key,
  v int not null default 1,
  seq int not null default 0,
  host text not null,
  players jsonb not null default '[]',
  board jsonb,
  bv int not null default 0,
  inf jsonb,
  deck int[] not null default '{}',
  aperta boolean not null default true,
  carte jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.festa_tokens (
  code text not null references public.festa_rooms(code) on delete cascade,
  pid text not null,
  hash text not null,
  seen timestamptz not null default now(),
  primary key (code, pid)
);
create table public.festa_missions (
  id bigint generated always as identity primary key,
  code text not null references public.festa_rooms(code) on delete cascade,
  pid text not null,
  mid int not null,
  target text not null,
  status text not null default 'on'
);
create index festa_missions_code on public.festa_missions(code, pid);
create table public.festa_answers (
  code text not null references public.festa_rooms(code) on delete cascade,
  rid int not null,
  phase int not null,
  pid text not null,
  val jsonb not null,
  primary key (code, rid, phase, pid)
);
-- Tentativi per indirizzo (salvato solo come impronta), per frenare chi prova codici a caso.
create table public.festa_limits (
  k text not null,
  at timestamptz not null default now()
);
create index festa_limits_k on public.festa_limits(k, at);
alter table public.festa_limits enable row level security;
alter table public.festa_rooms enable row level security;
alter table public.festa_tokens enable row level security;
alter table public.festa_missions enable row level security;
alter table public.festa_answers enable row level security;
revoke all on public.festa_rooms, public.festa_tokens, public.festa_missions, public.festa_answers, public.festa_limits from anon, authenticated;

create function public.festa__hash(t text) returns text
language sql immutable set search_path = '' as $$ select encode(sha256(convert_to(coalesce(t, ''), 'UTF8')), 'hex') $$;

-- Toglie caratteri di controllo e invisibili, spazi doppi, e taglia.
create function public.festa__clean(t text, n int) returns text
language sql immutable set search_path = '' as $$
  select left(btrim(regexp_replace(regexp_replace(left(coalesce(t, ''), 1000), '[\u0001-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]', ' ', 'g'), '\s+', ' ', 'g')), n) $$;

-- cf-connecting-ip lo scrive Cloudflare e non si può falsificare; x-forwarded-for sì, quindi è solo la riserva.
create function public.festa__key(p_what text) returns text
language sql stable security definer set search_path = '' as $$
  select p_what || public.festa__hash(coalesce(h->>'cf-connecting-ip', h->>'x-forwarded-for', '') || current_date)
  from (select coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb h) q $$;

create function public.festa__over(p_what text, p_max int, p_win interval) returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) >= p_max from public.festa_limits where k = public.festa__key(p_what) and at > now() - p_win $$;

-- Entra nella stanza come giocatore e la blocca fino a fine operazione.
create function public.festa__in(p_code text, p_pid text, p_token text) returns public.festa_rooms
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms;
begin
  select * into r from public.festa_rooms where code = upper(p_code) for update;
  -- stesso errore se la lobby non c'è o se la chiave è sbagliata: non si deve capire quali codici esistono
  if not exists (select 1 from public.festa_tokens t where t.code = r.code and t.pid = p_pid and t.hash = public.festa__hash(p_token)) then
    raise exception 'Non sei più in questa lobby'; end if;
  return r;
end $$;

create function public.festa__save(r public.festa_rooms) returns void
language sql security definer set search_path = '' as $$
  update public.festa_rooms set v = r.v + 1, seq = r.seq, host = r.host, players = r.players,
    board = r.board, bv = r.bv, inf = r.inf, deck = r.deck, aperta = r.aperta, carte = r.carte, updated_at = now() where code = r.code;
$$;

create function public.festa__name(r public.festa_rooms, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare n text := btrim(public.festa__clean(p_name, 14));
begin
  if n = '' then raise exception 'Scrivi un nome'; end if;
  if jsonb_array_length(r.players) >= 20 then raise exception 'La lobby è piena: massimo 20 persone'; end if;
  if exists (select 1 from jsonb_array_elements(r.players) p where lower(p->>'n') = lower(n)) then
    raise exception 'C''è già % in questa lobby: usa un altro nome', n; end if;
  return n;
end $$;

-- Prima tinta libera tra le 20 disponibili sul sito.
create function public.festa__color(r public.festa_rooms) returns int
language sql security definer set search_path = '' as $$
  select min(c) from generate_series(0, 19) c
  where not exists (select 1 from jsonb_array_elements(r.players) p where (p->>'c')::int = c);
$$;

create function public.festa__log(r public.festa_rooms, e jsonb) returns public.festa_rooms
language plpgsql security definer set search_path = '' as $$
begin
  r.seq := r.seq + 1;
  r.inf := jsonb_set(r.inf, '{log}', (
    select coalesce(jsonb_agg(x order by o), '[]') from (
      select x, o from jsonb_array_elements(jsonb_build_array(e || jsonb_build_object('id', r.seq)) || (r.inf->'log'))
        with ordinality t(x, o) limit 25) q));
  return r;
end $$;

create function public.festa__pts(r public.festa_rooms, p_pid text, d int) returns public.festa_rooms
language plpgsql security definer set search_path = '' as $$
begin
  r.inf := jsonb_set(r.inf, array['pts', p_pid], to_jsonb(greatest(0, coalesce((r.inf->'pts'->>p_pid)::int, 0) + d)));
  return r;
end $$;

-- Dà una missione nuova: prima quelle mai uscite nella stanza, bersaglio diverso dagli altri attivi se si può.
create function public.festa__deal(r public.festa_rooms, p_pid text) returns void
language plpgsql security definer set search_path = '' as $$
declare m int; t text;
begin
  select d into m from unnest(r.deck) d
    where not exists (select 1 from public.festa_missions x where x.code = r.code and x.pid = p_pid and x.mid = d and x.status = 'on')
    order by (select count(*) from public.festa_missions x where x.code = r.code and x.mid = d), random() limit 1;
  select p->>'id' into t from jsonb_array_elements(r.players) p where p->>'id' <> p_pid
    order by (select count(*) from public.festa_missions x where x.code = r.code and x.pid = p_pid and x.target = p->>'id' and x.status = 'on'), random() limit 1;
  if m is not null and t is not null then
    insert into public.festa_missions(code, pid, mid, target) values (r.code, p_pid, m, t);
  end if;
end $$;

-- Quanti telefoni devono ancora rispondere al round.
create function public.festa__missing(r public.festa_rooms) returns int
language sql security definer set search_path = '' as $$
  select count(*)::int from jsonb_array_elements(r.players) p
  where (p->>'ph')::boolean
    and not coalesce(r.inf->'round'->'ex' ? (p->>'id'), false)
    and not exists (select 1 from public.festa_answers a where a.code = r.code and a.rid = (r.inf->'round'->>'id')::int
      and a.phase = (r.inf->'round'->>'ph')::int and a.pid = p->>'id');
$$;

create function public.festa__close(r public.festa_rooms) returns public.festa_rooms
language plpgsql security definer set search_path = '' as $$
declare q jsonb := r.inf->'round'; k text := q->>'k'; i int := (q->>'id')::int; f int := (q->>'ph')::int; res jsonb; pick record; ev jsonb; si int; no int;
begin
  if k = 'autore' and f = 1 then
    select a.pid, a.val->>'t' as t into pick from public.festa_answers a where a.code = r.code and a.rid = i and a.phase = 1 order by random() limit 1;
    if pick.pid is not null then
      -- fase 2: tutti vedono la frase; l'autore resta segreto in una risposta di fase 0
      insert into public.festa_answers values (r.code, i, 0, pick.pid, '{}');
      r.inf := jsonb_set(r.inf, '{round}', q || jsonb_build_object('ph', 2, 'said', pick.t, 'end', extract(epoch from now()) + 45));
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

create function public.festa_get(p_code text, p_pid text, p_token text, p_v int default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms;
begin
  select * into r from public.festa_rooms where code = upper(p_code);
  -- stesso errore se la lobby non c'è o se la chiave è sbagliata: non si deve capire quali codici esistono
  if not exists (select 1 from public.festa_tokens t where t.code = r.code and t.pid = p_pid and t.hash = public.festa__hash(p_token)) then
    raise exception 'Non sei più in questa lobby'; end if;
  if jsonb_typeof(r.inf->'round') = 'object' and (r.inf->'round'->>'end')::numeric < extract(epoch from now()) then
    r := public.festa__in(p_code, p_pid, p_token);
    if jsonb_typeof(r.inf->'round') = 'object' and (r.inf->'round'->>'end')::numeric < extract(epoch from now()) then
      r := public.festa__close(r); perform public.festa__save(r); r.v := r.v + 1;
    end if;
  end if;
  update public.festa_tokens set seen = now() where code = r.code and pid = p_pid and seen < now() - interval '20 seconds';
  if r.v = p_v then return jsonb_build_object('v', r.v, 'now', extract(epoch from now()), 'same', true); end if;
  return jsonb_build_object('v', r.v, 'now', extract(epoch from now()), 'code', r.code, 'host', r.host, 'players', r.players,
    'board', r.board, 'bv', r.bv, 'inf', r.inf, 'aperta', r.aperta, 'carte', r.carte,
    'gratis', not exists (select 1 from public.festa_missions m where m.code = r.code and m.pid = p_pid and m.status = 'cambio'),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'mid', m.mid, 't', m.target) order by m.id)
      from public.festa_missions m where m.code = r.code and m.pid = p_pid and m.status = 'on'), '[]'),
    'done', case when jsonb_typeof(r.inf->'round') = 'object' then exists (select 1 from public.festa_answers a where a.code = r.code and a.pid = p_pid
      and a.rid = (r.inf->'round'->>'id')::int and a.phase = (r.inf->'round'->>'ph')::int) else false end);
end $$;

create function public.festa_create(p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms; c text; tk text := gen_random_uuid()::text; abc text := 'ABCDEFGHJKLMNPRSTUVZ'; k int := 0;
begin
  delete from public.festa_limits where at < now() - interval '2 hours';
  delete from public.festa_rooms where updated_at < now() - interval '2 days'
    or (jsonb_array_length(players) < 2 and updated_at < now() - interval '3 hours');
  if public.festa__over('c', 20, '1 hour') then return '{"errore":"Hai creato troppe lobby: riprova tra un\u2019ora"}'; end if;
  insert into public.festa_limits(k) values (public.festa__key('c'));
  if (select count(*) from public.festa_rooms) >= 500 then raise exception 'Troppe lobby aperte: riprova più tardi'; end if;
  loop
    select string_agg(substr(abc, 1 + floor(random() * length(abc))::int, 1), '') into c from generate_series(1, 5);
    exit when not exists (select 1 from public.festa_rooms where code = c);
    k := k + 1; if k > 50 then raise exception 'Riprova'; end if;
  end loop;
  r.players := '[]';
  insert into public.festa_rooms(code, host, seq, players) values (c, 'p1', 1,
    jsonb_build_array(jsonb_build_object('id', 'p1', 'n', public.festa__name(r, p_name), 'c', 0, 'ph', true)));
  insert into public.festa_tokens(code, pid, hash) values (c, 'p1', public.festa__hash(tk));
  return jsonb_build_object('code', c, 'pid', 'p1', 'token', tk);
end $$;

create function public.festa_join(p_code text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms; tk text := gen_random_uuid()::text; i text; n text; k int;
begin
  if public.festa__over('j', 30, '10 minutes') then return '{"errore":"Troppi codici sbagliati: riprova tra 10 minuti"}'; end if;
  select * into r from public.festa_rooms where code = upper(btrim(left(p_code, 20))) and aperta for update;
  if not found then
    -- niente eccezione: annullerebbe anche il conteggio del tentativo
    insert into public.festa_limits(k) values (public.festa__key('j'));
    return '{"errore":"Nessuna lobby aperta con questo codice"}';
  end if;
  n := public.festa__name(r, p_name);
  r.seq := r.seq + 1; i := 'p' || r.seq;
  r.players := r.players || jsonb_build_object('id', i, 'n', n, 'c', public.festa__color(r), 'ph', true);
  insert into public.festa_tokens(code, pid, hash) values (r.code, i, public.festa__hash(tk));
  if r.inf->>'st' = 'on' then
    r := public.festa__pts(r, i, 0);
    for k in 1..3 loop perform public.festa__deal(r, i); end loop;
  end if;
  perform public.festa__save(r);
  return jsonb_build_object('code', r.code, 'pid', i, 'token', tk);
end $$;

-- Aggiunge qualcuno senza telefono (gioca solo al tabellone).
create function public.festa_add(p_code text, p_pid text, p_token text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token); n text;
begin
  if r.host <> p_pid then raise exception 'Può farlo solo chi ha creato la lobby'; end if;
  n := public.festa__name(r, p_name); r.seq := r.seq + 1;
  r.players := r.players || jsonb_build_object('id', 'p' || r.seq, 'n', n, 'c', public.festa__color(r), 'ph', false);
  perform public.festa__save(r); return public.festa_get(p_code, p_pid, p_token);
end $$;

create function public.festa_kick(p_code text, p_pid text, p_token text, p_who text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token); x record;
begin
  if r.host <> p_pid and p_who <> p_pid then raise exception 'Può farlo solo chi ha creato la lobby'; end if;
  select coalesce(jsonb_agg(p order by o), '[]') into r.players from jsonb_array_elements(r.players) with ordinality t(p, o) where p->>'id' <> p_who;
  delete from public.festa_tokens where code = r.code and pid = p_who;
  if not exists (select 1 from public.festa_tokens where code = r.code) then
    delete from public.festa_rooms where code = r.code; return '{}'; end if;
  if r.host = p_who then
    select p->>'id' into r.host from jsonb_array_elements(r.players) with ordinality t(p, o) where (p->>'ph')::boolean order by o limit 1; end if;
  if r.inf is not null then
    delete from public.festa_missions where code = r.code and pid = p_who;
    for x in update public.festa_missions set status = 'via' where code = r.code and target = p_who and status = 'on' returning pid loop
      perform public.festa__deal(r, x.pid); end loop;
    r.inf := jsonb_set(r.inf, '{acc}', (select coalesce(jsonb_agg(a), '[]') from jsonb_array_elements(r.inf->'acc') a where a->>'by' <> p_who and a->>'who' <> p_who));
  end if;
  perform public.festa__save(r);
  if p_who = p_pid then return '{}'; end if;
  return public.festa_get(p_code, p_pid, p_token);
end $$;

-- Chiude o riapre l'ingresso: a porta chiusa il codice non funziona più.
create function public.festa_door(p_code text, p_pid text, p_token text, p_open boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token);
begin
  if r.host <> p_pid then raise exception 'Può farlo solo chi ha creato la lobby'; end if;
  r.aperta := coalesce(p_open, true); perform public.festa__save(r); return public.festa_get(p_code, p_pid, p_token);
end $$;

-- Carte scritte dal gruppo, mescolate a quelle del tabellone.
create function public.festa_card(p_code text, p_pid text, p_token text, p_k text, p_t text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token); t text := public.festa__clean(p_t, 160);
begin
  if p_k is null or p_k not in ('voto', 'obbligo', 'verita', 'giro', 'regola', 'bevi', 'missione') then raise exception 'Tipo di carta sconosciuto'; end if;
  if t = '' then raise exception 'Scrivi la carta'; end if;
  if jsonb_array_length(r.carte) >= 60 or (select count(*) from jsonb_array_elements(r.carte) c where c->>'p' = p_pid) >= 10 then
    raise exception 'Hai raggiunto il massimo: 10 carte a testa, 60 in tutto'; end if;
  r.seq := r.seq + 1;
  r.carte := r.carte || jsonb_build_object('id', r.seq, 'p', p_pid, 'k', p_k, 't', t);
  perform public.festa__save(r); return public.festa_get(p_code, p_pid, p_token);
end $$;

-- Toglie una carta: la propria, o qualsiasi se si ha il comando.
create function public.festa_uncard(p_code text, p_pid text, p_token text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token);
begin
  select coalesce(jsonb_agg(c order by o), '[]') into r.carte from jsonb_array_elements(r.carte) with ordinality t(c, o)
    where not ((c->>'id')::bigint = p_id and (c->>'p' = p_pid or r.host = p_pid));
  perform public.festa__save(r); return public.festa_get(p_code, p_pid, p_token);
end $$;

-- Chiude la lobby e cancella tutto: giocatori, partite, missioni, risposte e carte.
create function public.festa_end(p_code text, p_pid text, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token);
begin
  if r.host <> p_pid then raise exception 'Può farlo solo chi ha creato la lobby'; end if;
  delete from public.festa_rooms where code = r.code;
  return '{}';
end $$;

-- Se il telefono di chi ha creato la lobby muore, un altro prende il comando.
create function public.festa_host(p_code text, p_pid text, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token);
begin
  if exists (select 1 from public.festa_tokens where code = r.code and pid = r.host and seen > now() - interval '60 seconds') then
    raise exception 'Chi ha il comando è ancora collegato'; end if;
  r.host := p_pid; perform public.festa__save(r); return public.festa_get(p_code, p_pid, p_token);
end $$;

create function public.festa_board(p_code text, p_pid text, p_token text, p_bv int, p_board jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token);
begin
  if length(p_board::text) > 20000 or jsonb_typeof(p_board) not in ('object', 'null') then raise exception 'Partita non valida'; end if;
  -- partita nuova: solo chi ha il comando. Partita in corso: chi è di turno, o chiunque se chi è di turno non ha il telefono.
  if r.host <> p_pid then
    if r.board is null or p_board->>'g' is distinct from r.board->>'g' then raise exception 'Può farlo solo chi ha creato la lobby'; end if;
    if exists (select 1 from jsonb_array_elements(r.players) p where p->>'id' = r.board->'order'->>((r.board->>'turn')::int) and p->>'id' <> p_pid and (p->>'ph')::boolean) then
      raise exception 'Non è il tuo turno'; end if;
  end if;
  if r.bv = p_bv then
    r.board := nullif(p_board, 'null'); r.bv := r.bv + 1; perform public.festa__save(r);
  end if;
  return public.festa_get(p_code, p_pid, p_token);
end $$;

create function public.festa_inf_start(p_code text, p_pid text, p_token text, p_lvl int, p_every int, p_deck int[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token); p jsonb; k int;
begin
  if r.host <> p_pid then raise exception 'Può farlo solo chi ha creato la lobby'; end if;
  if (select count(*) from jsonb_array_elements(r.players) x where (x->>'ph')::boolean) < 3 then raise exception 'Servono almeno 3 telefoni collegati'; end if;
  if coalesce(cardinality(p_deck), 0) not between 5 and 500 then raise exception 'Mazzo non valido'; end if;
  delete from public.festa_missions where code = r.code;
  delete from public.festa_answers where code = r.code;
  r.deck := p_deck; r.seq := r.seq + 1;
  r.inf := jsonb_build_object('st', 'on', 'g', r.seq, 'lvl', least(3, greatest(1, p_lvl)), 'every', least(60, greatest(3, p_every)), 'pts', '{}'::jsonb, 'log', '[]'::jsonb,
    'acc', '[]'::jsonb, 'round', null, 'last', null, 'used', '[]'::jsonb, 'next', extract(epoch from now()) + 180);
  for p in select x from jsonb_array_elements(r.players) x where (x->>'ph')::boolean loop
    r := public.festa__pts(r, p->>'id', 0);
    for k in 1..3 loop perform public.festa__deal(r, p->>'id'); end loop;
  end loop;
  perform public.festa__save(r); return public.festa_get(p_code, p_pid, p_token);
end $$;

create function public.festa_inf_end(p_code text, p_pid text, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token);
begin
  if r.host <> p_pid then raise exception 'Può farlo solo chi ha creato la lobby'; end if;
  if r.inf->>'st' = 'on' then
    r.inf := r.inf || jsonb_build_object('st', 'end', 'round', null, 'acc', '[]'::jsonb, 'reveal',
      (select coalesce(jsonb_agg(jsonb_build_object('p', pid, 'mid', mid, 't', target, 's', status) order by id), '[]')
       from public.festa_missions where code = r.code and status in ('on', 'fatta', 'sgamata')));
    delete from public.festa_missions where code = r.code;
    perform public.festa__save(r);
  end if;
  return public.festa_get(p_code, p_pid, p_token);
end $$;

-- p_what: 'fatta' oppure 'cambio'
create function public.festa_mission(p_code text, p_pid text, p_token text, p_id bigint, p_what text) returns jsonb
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
    else r := public.festa__log(r, jsonb_build_object('t', 'cambio', 'by', p_pid, 'gr', gratis)); end if;
    perform public.festa__deal(r, p_pid); perform public.festa__save(r);
  end if;
  return public.festa_get(p_code, p_pid, p_token);
end $$;

create function public.festa_accuse(p_code text, p_pid text, p_token text, p_who text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token);
begin
  if r.inf->>'st' is distinct from 'on' then raise exception 'La partita non è in corso'; end if;
  if p_who = p_pid or not exists (select 1 from public.festa_tokens where code = r.code and pid = p_who) then raise exception 'Scegli qualcuno col telefono'; end if;
  if exists (select 1 from jsonb_array_elements(r.inf->'acc') a where a->>'by' = p_pid) then raise exception 'Hai già un''accusa in sospeso'; end if;
  r.seq := r.seq + 1;
  r.inf := jsonb_set(r.inf, '{acc}', (r.inf->'acc') || jsonb_build_object('id', r.seq, 'by', p_pid, 'who', p_who));
  perform public.festa__save(r); return public.festa_get(p_code, p_pid, p_token);
end $$;

-- L'accusato ammette (indicando la missione) oppure nega (p_mission nullo).
create function public.festa_reply(p_code text, p_pid text, p_token text, p_acc int, p_mission bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token); a jsonb; m record;
begin
  select x into a from jsonb_array_elements(r.inf->'acc') x where (x->>'id')::int = p_acc and x->>'who' = p_pid;
  if a is null then return public.festa_get(p_code, p_pid, p_token); end if;
  if p_mission is not null then
    update public.festa_missions set status = 'sgamata' where id = p_mission and code = r.code and pid = p_pid and status = 'on' returning * into m;
    if m.id is null then raise exception 'Missione non trovata'; end if;
    r := public.festa__pts(r, a->>'by', 1);
    r := public.festa__log(r, jsonb_build_object('t', 'sgamata', 'by', a->>'by', 'who', p_pid, 'mid', m.mid, 'tg', m.target));
    perform public.festa__deal(r, p_pid);
  else r := public.festa__log(r, jsonb_build_object('t', 'innocente', 'by', a->>'by', 'who', p_pid)); end if;
  r.inf := jsonb_set(r.inf, '{acc}', (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(r.inf->'acc') x where (x->>'id')::int <> p_acc));
  perform public.festa__save(r); return public.festa_get(p_code, p_pid, p_token);
end $$;

-- Apre un round per tutti. Chiunque lo può far partire quando è ora; chi ha la lobby quando vuole.
create function public.festa_round(p_code text, p_pid text, p_token text, p_k text, p_i int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token); t numeric := extract(epoch from now());
begin
  if p_k not in ('punta', 'quanti', 'patto', 'riflessi', 'autore') or p_i not between 0 and 199 then raise exception 'Round sconosciuto'; end if;
  if r.inf->>'st' = 'on' and jsonb_typeof(r.inf->'round') is distinct from 'object'
     and (r.host = p_pid or t >= (r.inf->>'next')::numeric) then
    r.seq := r.seq + 1;
    r.inf := r.inf || jsonb_build_object('round', jsonb_build_object('id', r.seq, 'k', p_k, 'i', p_i, 'ph', 1,
      'go', t + 7 + random() * 5, 'end', t + case p_k when 'riflessi' then 25 when 'autore' then 100 else 60 end),
      'used', case when jsonb_array_length(r.inf->'used') < 300 then r.inf->'used' else '[]' end || to_jsonb(p_k || p_i));
    perform public.festa__save(r);
  end if;
  return public.festa_get(p_code, p_pid, p_token);
end $$;

create function public.festa_contest(p_code text, p_pid text, p_token text, p_ev int) returns jsonb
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
    'end', extract(epoch from now()) + 45));
  perform public.festa__save(r); return public.festa_get(p_code, p_pid, p_token);
end $$;

create function public.festa_answer(p_code text, p_pid text, p_token text, p_rid int, p_ph int, p_val jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.festa_rooms := public.festa__in(p_code, p_pid, p_token); q jsonb := r.inf->'round'; k text := q->>'k'; val jsonb;
begin
  if jsonb_typeof(q) = 'object' and (q->>'id')::int = p_rid and (q->>'ph')::int = p_ph and not coalesce(q->'ex' ? p_pid, false) then
    -- si tiene solo il campo previsto, nel tipo previsto
    val := case
      when k = 'punta' or (k = 'autore' and p_ph = 2) then jsonb_build_object('p', p_val->>'p')
      when k = 'autore' then jsonb_build_object('t', public.festa__clean(p_val->>'t', 140))
      when k = 'quanti' then jsonb_build_object('y', (p_val->>'y')::boolean, 'g', least(20, greatest(0, (p_val->>'g')::int)))
      when k = 'patto' then jsonb_build_object('f', (p_val->>'f')::boolean)
      when k = 'riflessi' then jsonb_build_object('ms', least(9999, greatest(-1, (p_val->>'ms')::int)))
      when k = 'giuria' then jsonb_build_object('ok', (p_val->>'ok')::boolean) end;
    if exists (select 1 from jsonb_each(val) e where e.value = 'null' or e.value = '""') then raise exception 'Risposta incompleta'; end if;
    if val ? 'p' and not exists (select 1 from jsonb_array_elements(r.players) p where p->>'id' = val->>'p') then raise exception 'Giocatore non trovato'; end if;
    insert into public.festa_answers values (r.code, p_rid, p_ph, p_pid, val) on conflict do nothing;
    if public.festa__missing(r) = 0 then r := public.festa__close(r); perform public.festa__save(r); end if;
  end if;
  return public.festa_get(p_code, p_pid, p_token);
end $$;

-- Solo le funzioni senza doppio trattino basso si possono chiamare dal sito.
do $$ declare f record; begin
  for f in select p.oid::regprocedure s, p.proname n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'festa\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.s);
    if f.n not like 'festa\_\_%' then execute format('grant execute on function %s to anon', f.s); end if;
  end loop;
end $$;
