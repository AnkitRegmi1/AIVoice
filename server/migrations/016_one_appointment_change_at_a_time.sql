-- Any change to a booking makes Postgres compare it with overlapping ones, even when only its sync state
-- changed. A caller booking a time while the calendar sync claimed the booking already there could leave
-- the two waiting for each other, and Postgres would cancel one of them. Taking turns from the start of
-- each statement, before any row is locked, rules that out. A turn lasts a few milliseconds.
CREATE FUNCTION appointments_take_turns() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock('appointments'::regclass::oid::int, 0);
  RETURN NULL;
END $$;
CREATE TRIGGER appointments_take_turns BEFORE INSERT OR UPDATE ON appointments
  FOR EACH STATEMENT EXECUTE FUNCTION appointments_take_turns();
