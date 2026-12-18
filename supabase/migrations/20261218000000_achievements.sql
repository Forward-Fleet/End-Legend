-- ═══════════════════════════════════════════════
-- EndLegend 成就系统（Supabase GitHub 集成自动执行）
-- 幂等：可重复执行，已存在的表/策略/数据不会报错或被破坏
-- 手动执行也可用：supabase db push 或 SQL Editor
-- ═══════════════════════════════════════════════

-- 1. 成就定义表（写入官网上线时的固定成就）
create table if not exists public.achievements (
  id text primary key,
  name text not null,
  description text not null default '',
  hint text,                      -- 半隐藏成就的提示
  visibility text not null default 'public', -- public | hidden | semi
  icon text,                      -- SVG path / 标识
  sort_order int not null default 0,
  active boolean not null default true
);
alter table public.achievements enable row level security;
drop policy if exists "Anyone can read achievements" on public.achievements;
create policy "Anyone can read achievements" on public.achievements for select using (true);

-- 2. 成就事件表（每次解锁一条记录）
create table if not exists public.achievement_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  achievement_id text not null references public.achievements(id) on delete cascade,
  match_summary jsonb,
  unlocked_at timestamptz not null default now(),
  unique(user_id, achievement_id)
);
alter table public.achievement_events enable row level security;
drop policy if exists "Users read own achievements" on public.achievement_events;
create policy "Users read own achievements" on public.achievement_events for select using (auth.uid() = user_id);

-- 3. 服务端授权表（server_token → 允许的服务器）
create table if not exists public.game_servers (
  token text primary key,
  name text not null default '',
  owner_id uuid references auth.users(id),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.game_servers enable row level security;
-- 服务端用 service_role 访问，客户端无权读

-- 4. 房间对局计数表（服务器蛀虫：同房间10局）
create table if not exists public.room_match_counts (
  room_key text primary key,
  matches int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.room_match_counts enable row level security;

-- 5. 种子数据：全部成就
insert into public.achievements (id,name,description,hint,visibility,sort_order) values
  ('first_blood','传说之始','首次造成伤害',null,'public',1),
  ('divine_punishment','神罚','单次造成十点以上真伤',null,'public',2),
  ('flash_step','闪身步','你的单位用圣盾挡下致命伤害',null,'hidden',3),
  ('no_such_thing','不吃这套','触发一次绝对真伤穿透免疫',null,'public',4),
  ('vengeance','有仇必报','单局触发 10 次反击',null,'public',5),
  ('late_comer','后来居上','首次在后手补偿轮打出 2 张牌',null,'public',6),
  ('vault_full','金库装满','单局结晶达到 10 上限',null,'public',7),
  ('rich_spend','有钱任性','载荷被增加到 15 以上',null,'public',8),
  ('five_strikes','闪电五连鞭','单回合打出 5 张牌',null,'hidden',9),
  ('one_more','再贪一下','首次触发回响第 2 次',null,'hidden',10),
  ('learn_by_do','现学现卖','用探底选到一张关键牌并当回合打出',null,'public',11),
  ('i_refuse','我不服！','不屈单位在 0 血状态杀敌',null,'public',12),
  ('forecast','看我预判','用奥秘挡下或反制一次攻击',null,'hidden',13),
  ('time_rewind','时光倒流','首次完成回溯',null,'public',14),
  ('game_winner','杀死比赛','首胜',null,'public',15),
  ('untouched','衣角微脏','无伤获胜（HP 未损失）',null,'hidden',16),
  ('four_kings','傲视群雄','4 人局获胜',null,'public',17),
  ('first_room','半个腐竹','在全员准备后开始的第一局',null,'hidden',18),
  ('spectator_chat','吃瓜人','观战一局并发表一条聊天',null,'hidden',19),
  ('empty_city','空城计','手牌打空且场上无单位，撑过一整个对手回合','什么都没有，也是一种防守。','semi',20),
  ('classic','典中典','用同一张牌在一局内触发 3 次回响','历史总是惊人地相似。','semi',21),
  ('greedy_end','贪到最后一无所有','载荷加到 15 以上后输掉','钱还在，人没了。','semi',22),
  ('polite','你礼貌吗','击杀溢出超过 10 点或秒杀/移出对手','杀鸡用牛刀。','semi',23),
  ('just_visiting','到此一游','在他人服务器打出第一张牌','客场作战。','semi',24),
  ('server_worm','服务器蛀虫','在同一房间连续打满 10 局',null,'semi',25)
on conflict (id) do update set name=excluded.name, description=excluded.description,
  hint=excluded.hint, visibility=excluded.visibility, sort_order=excluded.sort_order;

-- 7. 表级授权：官网前端以 authenticated 身份读成就（缺 SELECT 会导致全部显示未解锁）
grant usage on schema public to authenticated;
grant select on public.achievements to authenticated;
grant select on public.achievement_events to authenticated;
grant select on public.room_match_counts to authenticated;
-- 服务端用 service_role 写入
grant all on public.achievements to service_role;
grant all on public.achievement_events to service_role;
grant all on public.room_match_counts to service_role;
grant all on public.game_servers to service_role;


-- 6. 房间计数函数
create or replace function public.increment_room_matches(p_room_key text)
returns void language plpgsql security definer as $$
begin
  insert into public.room_match_counts(room_key, matches, updated_at)
  values (p_room_key, 1, now())
  on conflict (room_key) do update set matches = public.room_match_counts.matches + 1, updated_at = now();
end;
$$;
