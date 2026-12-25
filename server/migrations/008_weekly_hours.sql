-- Machine-readable opening hours so bookings outside them are rejected in code, not only in the prompt.
-- Format: {"monday": [["09:00","18:00"]], ..., "sunday": []}. NULL means not configured and not enforced.
ALTER TABLE business_info ADD COLUMN IF NOT EXISTS weekly_hours JSONB;

-- Only the untouched seed text is translated. Hours a business wrote itself are never guessed at.
UPDATE business_info SET weekly_hours = '{
  "monday": [["09:00","18:00"]], "tuesday": [["09:00","18:00"]], "wednesday": [["09:00","18:00"]],
  "thursday": [["09:00","18:00"]], "friday": [["09:00","18:00"]], "saturday": [["10:00","16:00"]], "sunday": []
}'
WHERE weekly_hours IS NULL
  AND business_hours = 'Monday to Friday 9 AM to 6 PM, Saturday 10 AM to 4 PM. Closed Sunday.';
