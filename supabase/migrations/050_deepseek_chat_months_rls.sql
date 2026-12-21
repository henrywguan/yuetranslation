-- DeepSeek Chat turn meter: enable RLS with no anon/authenticated policies.
-- Matches chat_plugin_keys / guest_usage_months pattern — API uses service role only.
-- Migration 041 created the table + service_role RPC but omitted RLS.

alter table public.deepseek_chat_months enable row level security;

-- No policies for authenticated/anon — PostgREST clients cannot read/write turns.

comment on table public.deepseek_chat_months is
  'Monthly DeepSeek general-chat turns per user (Family/Business #/chat). Service-role API only; RLS on, no client policies.';

notify pgrst, 'reload schema';
