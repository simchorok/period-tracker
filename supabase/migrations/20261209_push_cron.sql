-- 웹 푸시 예약 발송 (기획서 I): 10분마다 send-push 함수를 부른다. 매일 새벽 90일 지난 발송 기록을 지운다.
-- 비밀값은 Vault('push_cron_secret')에서 읽는다.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'send-push-every-10min',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := 'https://nzxtpfgjiysmkecktekw.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret' limit 1)
    ),
    body := '{"cron":true}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);

select cron.schedule(
  'push-log-cleanup-daily',
  '15 19 * * *', -- 한국 시간 04:15
  $$ delete from public.push_log where sent_at < now() - interval '90 days'; $$
);
