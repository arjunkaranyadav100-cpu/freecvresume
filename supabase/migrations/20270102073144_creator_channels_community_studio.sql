-- Public aggregates are separate from private reader and follower identities.
create table public.fcv_channels(
 creator uuid primary key references auth.users on delete cascade,
 name text not null check(length(name) between 2 and 60),
 bio text not null check(length(bio)<=280)
);
create table public.fcv_follows(
 fan uuid references auth.users on delete cascade,
 creator uuid references auth.users on delete cascade,
 primary key(fan,creator),check(fan<>creator)
);
create index fcv_fan_count on public.fcv_follows(creator);
create table public.fcv_feedback(
 note text references public.study_notes(id) on delete cascade,
 member uuid references auth.users on delete cascade,
 liked boolean not null default false, stars smallint check(stars between 1 and 5),
 body text check(length(body) between 2 and 500),
 posted timestamptz, visible boolean not null default false,
 primary key(note,member)
);
create index fcv_feedback_member on public.fcv_feedback(member,posted);
alter table public.fcv_channels enable row level security;
alter table public.fcv_follows enable row level security;
alter table public.fcv_feedback enable row level security;
revoke all on public.fcv_channels,public.fcv_follows,public.fcv_feedback from public,anon,authenticated;

create function public.fcv_community(op text default 'feed',target uuid default null,nid text default null,val text default null,extra text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); owner_id uuid; admin_ok boolean; result jsonb;
begin
 if op='feed' then
  with published as (select id,creator_id from public.study_notes where moderation_status='approved' and category<>'_chunk' and creator_id is not null)
  select jsonb_build_object('viewer',me,
  'channels',coalesce((select jsonb_object_agg(c.creator_id,jsonb_build_object('name',p.name,'bio',p.bio,
    'followers',(select count(*) from public.fcv_follows where creator=c.creator_id),
    'following',exists(select from public.fcv_follows where creator=c.creator_id and fan=me)))
    from (select distinct creator_id from published) c left join public.fcv_channels p on p.creator=c.creator_id),'{}'),
  'notes',coalesce((select jsonb_object_agg(note,summary) from (
   select note,jsonb_build_object('likes',count(*) filter(where liked),'rating',round(avg(stars),1),'votes',count(stars),
    'comments',count(*) filter(where visible and body is not null),'liked',bool_or(member=me and liked),'stars',max(stars) filter(where member=me)) summary
   from public.fcv_feedback f join published n on n.id=f.note group by note) s),'{}')) into result;
  return result;
 end if;
 if op='comments' then
  return coalesce((select jsonb_agg(x) from (select body,posted from public.fcv_feedback f
    join public.study_notes n on n.id=f.note where note=nid and n.moderation_status='approved' and n.category<>'_chunk'
    and visible and body is not null order by posted desc limit 50)x),'[]');
 end if;
 if me is null or not exists(select from auth.users where id=me and email_confirmed_at is not null and is_anonymous is false) then
   raise exception 'Sign in with a verified account.'; end if;
 admin_ok:=public.is_profile_admin() is true;
 if op='profile' then
   if val is null or length(trim(val)) not between 2 and 60 or length(extra)>280 or concat(val,extra) ~ '@|[0-9]{10}' then raise exception 'Use a public name and bio without contact details.';end if;
   insert into public.fcv_channels values(me,trim(val),trim(coalesce(extra,''))) on conflict(creator) do update set name=excluded.name,bio=excluded.bio;
 elsif op='follow' then
   if val='yes' and target<>me and exists(select from public.study_notes where creator_id=target and moderation_status='approved' and category<>'_chunk') then
     insert into public.fcv_follows values(me,target) on conflict do nothing;
   elsif val='no' then delete from public.fcv_follows where fan=me and creator=target;
   else raise exception 'Invalid creator.'; end if;
 elsif op in ('like','stars','comment') then
   select creator_id into owner_id from public.study_notes where id=nid and moderation_status='approved' and category<>'_chunk';
   if owner_id is null or owner_id=me then raise exception 'Choose another creator’s published note.'; end if;
   if op='like' and val in ('yes','no') then
     insert into public.fcv_feedback(note,member,liked) values(nid,me,val='yes') on conflict(note,member) do update set liked=excluded.liked;
   elsif op='stars' and val ~ '^[0-5]$' then
     insert into public.fcv_feedback(note,member,stars) values(nid,me,nullif(val,'0')::smallint) on conflict(note,member) do update set stars=excluded.stars;
   elsif op='comment' and (val='' or length(trim(val)) between 2 and 500) then
     perform pg_advisory_xact_lock(791,hashtext(me::text));
     if val<>'' and (select count(*) from public.fcv_feedback where member=me and posted>now()-interval '1 hour')>=10 then raise exception 'Comment limit reached. Try later.';end if;
     insert into public.fcv_feedback(note,member,body,posted) values(nid,me,nullif(trim(val),''),clock_timestamp())
     on conflict(note,member) do update set body=excluded.body,posted=excluded.posted,visible=false;
   else raise exception 'Check rating or comment length.';end if;
 elsif op='queue' and admin_ok then
   return coalesce((select jsonb_agg(q) from (select f.note,n.title,f.body,f.posted,f.member,f.visible from public.fcv_feedback f join public.study_notes n on n.id=f.note
     where f.body is not null order by f.visible,f.posted desc limit 100)q),'[]');
 elsif op in ('allow','remove') and admin_ok then
   update public.fcv_feedback set visible=op='allow',body=case when op='allow' then body end
   where member=target and note=nid and posted=extra::timestamptz and body is not null and (op='remove' or member<>me);
   if not found then raise exception 'Refresh queue or use another moderator.';end if;
 else raise exception 'Action unavailable.'; end if;
 return '{"ok":true}'::jsonb;
end $$;
revoke all on function public.fcv_community(text,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.fcv_community(text,uuid,text,text,text) to anon,authenticated;

-- Keep earlier publications intact. New matching uploads require manual rights review.
create index if not exists fcv_pdf_hash_lookup on public.study_notes(pdf_sha256) where pdf_sha256 is not null;
create function public.fcv_duplicate_review() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if nullif(new.pdf_sha256,'') is null or new.category='_chunk' then return new;end if;
 if tg_op='UPDATE' and new.pdf_sha256 is not distinct from old.pdf_sha256 then return new;end if;
 perform pg_advisory_xact_lock(792,hashtext(new.pdf_sha256));
 if exists(select from public.study_notes where pdf_sha256=new.pdf_sha256 and creator_id<>new.creator_id and id<>new.id and storage_path is not null) then
   new.moderation_status:='pending';
   new.moderation_note:='Identical PDF found on another account. Verify ownership before approval.';
 end if;
 return new;
end $$;
revoke all on function public.fcv_duplicate_review() from public,anon,authenticated;
create trigger fcv_duplicate_review before insert or update of pdf_sha256 on public.study_notes for each row execute function public.fcv_duplicate_review();

create function public.fcv_studio() returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid();today date:=(now() at time zone 'Asia/Kolkata')::date; result jsonb;
begin
 if me is null then raise exception 'Sign in required.'; end if;
 with activity as (
 select (r.counted_at at time zone 'Asia/Kolkata')::date d,1 v,0 s,0::bigint earned,0::bigint ads from public.pdf_readers r join public.study_notes n on n.id=r.note_id where n.creator_id=me
 union all
 select (l.created_at at time zone 'Asia/Kolkata')::date,0,(l.entry_type='sale_credit')::int,
 case when l.entry_type='refund_debit' then -abs(l.net_paise) else l.net_paise end,0
 from public.creator_ledger l join public.marketplace_orders o on o.id=l.order_id where l.creator_user_id=me and o.note_id not like 'custom-note-fcvtest-%'
 union all
 select (verified_at at time zone 'Asia/Kolkata')::date,0,0,0,creator_share_paise from public.verified_note_ad_revenue where creator_user_id=me
 ), series as (
 select 'day' kind,d,sum(v) views,sum(s) sales,sum(earned) net,sum(ads) ad from activity where d>=today-29 group by d
 union all
 select 'month',date_trunc('month',d)::date,sum(v),sum(s),sum(earned),sum(ads) from activity where d>=date_trunc('month',today)-interval '11 months' group by 2
 )
 select jsonb_build_object('today',today,'series',coalesce((select jsonb_agg(series) from series),'[]'),
 'profile',(select jsonb_build_object('name',name,'bio',bio) from public.fcv_channels where creator=me),
 'reports',coalesce((select jsonb_agg(x) from (select report_month,sum(gross_paise) gross,sum(creator_share_paise) share,sum(platform_share_paise) platform from public.verified_note_ad_revenue where creator_user_id=me group by 1 order by 1 desc limit 12)x),'[]')) into result;
 return result;
end $$;
revoke all on function public.fcv_studio() from public,anon,authenticated;
grant execute on function public.fcv_studio() to authenticated;

-- Trusted reconciliation only. Never infer money from views or accept browser allocations.
create function public.fcv_import_verified_ads(month_start date,report_id text,total_paise bigint,allocations jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare n bigint;
begin
 if total_paise is null or total_paise<=0 or month_start is null or month_start>=date_trunc('month',now() at time zone 'Asia/Kolkata')
   or coalesce(length(trim(report_id)),0) not between 3 and 160 or jsonb_typeof(allocations) is distinct from 'array'
   then raise exception 'Expected a closed month and a verified report.';end if;
 perform pg_advisory_xact_lock(793,hashtext(trim(report_id)));
 if exists(select from public.verified_note_ad_revenue where report_reference=trim(report_id)) then raise exception 'Report already imported.';end if;
 with items as (select * from jsonb_to_recordset(allocations) as x(note_id text,gross_paise bigint)),
 imported as (
 insert into public.verified_note_ad_revenue(note_id,creator_user_id,report_month,report_reference,gross_paise)
 select i.note_id,s.creator_id,month_start,trim(report_id),i.gross_paise from items i join public.study_notes s on i.note_id=s.id
 where s.created_at < ((month_start + interval '1 month') at time zone 'Asia/Kolkata')
 returning gross_paise)
 select count(*) into n from imported having sum(gross_paise)=total_paise;
 if n is distinct from jsonb_array_length(allocations)::bigint then raise exception 'Missing PDF or report total mismatch.';end if;
 return n;
end $$;
revoke all on function public.fcv_import_verified_ads(date,text,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.fcv_import_verified_ads(date,text,bigint,jsonb) to service_role;
