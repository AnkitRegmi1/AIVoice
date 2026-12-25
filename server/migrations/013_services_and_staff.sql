CREATE TABLE services (
  id        SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,
  minutes   INTEGER NOT NULL CHECK (minutes BETWEEN 5 AND 480),
  -- Removed ones are kept, because old appointments refer to them.
  active    BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (tenant_id, id)
);

CREATE TABLE staff (
  id           SERIAL PRIMARY KEY,
  tenant_id    INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  -- Same format as business_info.weekly_hours. NULL means whenever the business is open.
  weekly_hours JSONB,
  -- NULL means every service.
  service_ids  INTEGER[],
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (tenant_id, id)
);
ALTER TABLE services ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff    ENABLE ROW LEVEL SECURITY;

-- Every business can always take a booking: one 45-minute service and one person, as before.
INSERT INTO business_info (tenant_id) SELECT id FROM tenants ON CONFLICT (tenant_id) DO NOTHING;
INSERT INTO services (tenant_id, name, minutes) SELECT id, 'Appointment', 45 FROM tenants ORDER BY id;
INSERT INTO staff (tenant_id, name) SELECT id, 'Staff' FROM tenants ORDER BY id;

CREATE FUNCTION tenants_add_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO business_info (tenant_id) VALUES (NEW.id);
  INSERT INTO services (tenant_id, name, minutes) VALUES (NEW.id, 'Appointment', 45);
  INSERT INTO staff (tenant_id, name) VALUES (NEW.id, 'Staff');
  RETURN NULL;
END $$;
CREATE TRIGGER tenants_add_defaults AFTER INSERT ON tenants FOR EACH ROW EXECUTE FUNCTION tenants_add_defaults();

-- The length is copied onto the appointment, so changing a service leaves existing bookings alone.
ALTER TABLE appointments
  ADD COLUMN service_id INTEGER,
  ADD COLUMN staff_id   INTEGER,
  ADD COLUMN minutes    INTEGER NOT NULL DEFAULT 45 CHECK (minutes BETWEEN 5 AND 480);
UPDATE appointments a SET service_id = s.id, staff_id = p.id
FROM services s, staff p WHERE s.tenant_id = a.tenant_id AND p.tenant_id = a.tenant_id;
ALTER TABLE appointments
  ALTER COLUMN service_id SET NOT NULL,
  ALTER COLUMN staff_id SET NOT NULL,
  ALTER COLUMN minutes DROP DEFAULT,
  ADD FOREIGN KEY (tenant_id, service_id) REFERENCES services (tenant_id, id),
  ADD FOREIGN KEY (tenant_id, staff_id) REFERENCES staff (tenant_id, id);

-- One booking at a time per person, instead of per business.
ALTER TABLE appointments DROP CONSTRAINT appointments_no_overlap;
ALTER TABLE appointments ADD CONSTRAINT appointments_no_overlap
  EXCLUDE USING gist (
    staff_id WITH =,
    tsrange(scheduled_at AT TIME ZONE 'UTC',
            (scheduled_at AT TIME ZONE 'UTC') + make_interval(mins => minutes), '[)') WITH &&
  ) WHERE (status = 'booked');

-- With several staff, repeating a request would no longer collide with the first booking: it would
-- go to the next free person. This makes the repeat fail instead.
CREATE UNIQUE INDEX appointments_no_repeat
  ON appointments (tenant_id, call_sid, scheduled_at, LOWER(caller_name)) WHERE status = 'booked';

-- As in 009, but also when the appointment moves to another person.
DROP TRIGGER appointments_queue_calendar_sync ON appointments;
CREATE TRIGGER appointments_queue_calendar_sync
  BEFORE UPDATE OF status, scheduled_at, caller_name, staff_id ON appointments
  FOR EACH ROW
  WHEN ((OLD.status, OLD.scheduled_at, OLD.caller_name, OLD.staff_id)
        IS DISTINCT FROM (NEW.status, NEW.scheduled_at, NEW.caller_name, NEW.staff_id))
  EXECUTE FUNCTION appointments_queue_calendar_sync();
