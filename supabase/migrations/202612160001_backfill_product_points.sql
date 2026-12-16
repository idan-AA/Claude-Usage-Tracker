-- One-time fix for usage history recorded before function version 4.
--
-- Before version 4, each product row (Claude Code, chat, Cowork) held the product's SHARE of weekly usage
-- instead of the weekly points it used, and the Fable model share was not recorded at all.
-- Once an hour the raw usage response was kept with the row, and it holds the right numbers
-- (seven_day_breakdown.rows[].percent_of_limit and weekly_scoped_shares). This rebuilds the product and
-- model entries of those rows from it. Rows without a raw response are left as they are; the report skips
-- their old product entries, so the product mix before this point is built from the hourly rows only.
--
-- Safe to run more than once: rows already rebuilt (or written by version 4) are skipped.
-- Run step 1 first to see how many rows will change, then step 2, then step 3.

-- Step 1: how many rows would change.
select count(*) as rows_to_fix
  from public.claude_usage_history h
 where h.provider = 'claude'
   and jsonb_path_exists(h.usage, '$.seven_day_breakdown.rows[*] ? (@.percent_of_limit.type() == "number")')
   and not h.meters @> '[{"of_limit": true}]';

-- Step 2: rebuild them. It is one statement, so it either changes every row or none.

update public.claude_usage_history h
   set meters =
         coalesce((select jsonb_agg(x) from jsonb_array_elements(h.meters) x
                    where coalesce(x->>'kind', '') not in ('surface', 'model')), '[]'::jsonb)
      || coalesce((select jsonb_agg(jsonb_build_object(
                      'key', 'surface:' || coalesce(r->>'key', r->>'display_name', 'other'),
                      'label', coalesce(r->>'display_name', r->>'key', 'Other'),
                      'kind', 'surface',
                      'percent', (r->>'percent_of_limit')::numeric,
                      'resets_at', h.usage -> 'seven_day' ->> 'resets_at',
                      'of_limit', true))
                    from jsonb_array_elements(h.usage -> 'seven_day_breakdown' -> 'rows') r
                   where jsonb_typeof(r -> 'percent_of_limit') = 'number'), '[]'::jsonb)
      || coalesce((select jsonb_agg(jsonb_build_object(
                      'key', 'model:' || lower(coalesce(l -> 'scope' -> 'model' ->> 'display_name', 'Scoped')),
                      'label', coalesce(l -> 'scope' -> 'model' ->> 'display_name', 'Scoped'),
                      'kind', 'model',
                      'percent', round(coalesce((l->>'percent_precise')::numeric, (l->>'percent')::numeric)
                                       * (sh->>'allowance_percent_of_weekly')::numeric / 100, 2),
                      'resets_at', coalesce(h.usage -> 'seven_day' ->> 'resets_at', l->>'resets_at')))
                    from jsonb_array_elements(case when jsonb_typeof(h.usage -> 'weekly_scoped_shares') = 'array'
                                                   then h.usage -> 'weekly_scoped_shares' else '[]'::jsonb end) sh
                    cross join lateral (select case when jsonb_typeof(sh -> 'limit_index') = 'number'
                                                    then h.usage -> 'limits' -> ((sh->>'limit_index')::int) end as l) li
                   where jsonb_typeof(sh -> 'limit_index') = 'number'
                     and jsonb_typeof(sh -> 'allowance_percent_of_weekly') = 'number'
                     and l is not null
                     and (jsonb_typeof(l -> 'percent_precise') = 'number' or jsonb_typeof(l -> 'percent') = 'number')), '[]'::jsonb)
 where h.provider = 'claude'
   and jsonb_path_exists(h.usage, '$.seven_day_breakdown.rows[*] ? (@.percent_of_limit.type() == "number")')
   and not h.meters @> '[{"of_limit": true}]';

-- Step 3: check. This should report 0.
select count(*) as rows_still_unfixed
  from public.claude_usage_history h
 where h.provider = 'claude'
   and jsonb_path_exists(h.usage, '$.seven_day_breakdown.rows[*] ? (@.percent_of_limit.type() == "number")')
   and not h.meters @> '[{"of_limit": true}]';

