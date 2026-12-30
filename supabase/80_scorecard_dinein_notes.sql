-- 80: scorecards. Speed of Service also shows the dine-in average ticket time (information only, not in the score).
-- Every aspect can carry notes with photos: things worth recording that do not cost points.
alter table evaluation_scores add column if not exists notes jsonb not null default '[]';

create or replace function eval_toast_period2(p_store text, p_from date, p_to date, p_goal int, p_goal2 int)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not (eval_can_score() or eval_is_admin()) then null else
    eval_toast_period(p_store, p_from, p_to) || jsonb_build_object(
      'pct_within', (select round(100.0 * count(*) filter (where seconds <= p_goal) / nullif(count(*), 0), 1) from toast_tickets where store_code = p_store and business_date between p_from and p_to and seconds > 0),
      'dt_pct_within', (select round(100.0 * count(*) filter (where seconds <= p_goal2) / nullif(count(*), 0), 1) from toast_tickets where store_code = p_store and business_date between p_from and p_to and seconds > 0 and dining_option ilike '%drive%'),
      'di_orders', (select count(*) from toast_tickets where store_code = p_store and business_date between p_from and p_to and seconds > 0 and dining_option ilike '%dine%'),
      'di_avg_sec', (select round(avg(seconds)) from toast_tickets where store_code = p_store and business_date between p_from and p_to and seconds > 0 and dining_option ilike '%dine%'))
  end
$$;
grant execute on function eval_toast_period2(text, date, date, int, int) to authenticated;

-- photos go with the aspect's comments instead of separate notes (the notes column stays, unused)
alter table evaluation_scores add column if not exists comment_photos text[] not null default '{}';
