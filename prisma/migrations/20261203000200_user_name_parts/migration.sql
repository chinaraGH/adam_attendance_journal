-- Фамилия, имя, отчество отдельно: первое слово ФИО - фамилия, второе - имя, остальное - отчество
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_name" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "first_name" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "middle_name" TEXT;

UPDATE "users"
SET "last_name"   = NULLIF(split_part(btrim(regexp_replace("display_name", '\s+', ' ', 'g')), ' ', 1), ''),
    "first_name"  = NULLIF(split_part(btrim(regexp_replace("display_name", '\s+', ' ', 'g')), ' ', 2), ''),
    "middle_name" = NULLIF(btrim(substring(btrim(regexp_replace("display_name", '\s+', ' ', 'g')) from '^[^ ]+ [^ ]+ (.*)$')), '')
WHERE "display_name" IS NOT NULL AND "last_name" IS NULL;
