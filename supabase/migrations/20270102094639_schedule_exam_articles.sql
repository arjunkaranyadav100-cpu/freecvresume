create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('freecv-exam-articles','*/5 * * * *',
 $$select net.http_get(url:='https://www.freecvresume.co.in/api/exam-updates?refresh=1',timeout_milliseconds:=55000)$$);
