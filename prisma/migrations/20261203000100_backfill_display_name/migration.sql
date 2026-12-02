-- ФИО у уже существующих пользователей (демо): берём из таблиц преподавателей и студентов
UPDATE "users" u SET "display_name" = t."name" FROM "teachers" t WHERE u."id" = t."id" AND u."display_name" IS NULL;
UPDATE "users" u SET "display_name" = s."name" FROM "students" s WHERE u."id" = s."id" AND u."display_name" IS NULL;
