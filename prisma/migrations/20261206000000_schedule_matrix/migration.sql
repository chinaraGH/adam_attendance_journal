-- Аудитория и вид занятия из Schedule
ALTER TABLE "class_sessions" ADD COLUMN IF NOT EXISTS "classroom" TEXT;
ALTER TABLE "class_sessions" ADD COLUMN IF NOT EXISTS "lesson_type" TEXT;

-- Ручное сопоставление имён преподавателей и групп из Schedule с данными Гауди
CREATE TABLE IF NOT EXISTS "schedule_name_aliases" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "schedule_name" TEXT NOT NULL,
  "target_id" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "schedule_name_aliases_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "schedule_name_aliases_kind_name_key" ON "schedule_name_aliases"("kind", "schedule_name");
