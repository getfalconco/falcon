-- Undoes supabase/migrations/20261227000200_falcon_events.sql. Deletes every stored event.

drop table if exists falcon.events;
