-- ФИО пользователя из Гауди (для шапки приложения и экрана администратора)
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "display_name" TEXT;
