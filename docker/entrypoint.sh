#!/bin/sh
# Запуск контейнера приложения: ждём базу, применяем миграции, стартуем Next.js.
set -e

if [ -z "$DATABASE_URL" ]; then
  echo "[entrypoint] DATABASE_URL не задан" >&2
  exit 1
fi

echo "[entrypoint] жду базу данных..."
i=0
until node -e "const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.\$queryRaw\`SELECT 1\`.then(()=>process.exit(0)).catch(()=>process.exit(1))" >/dev/null 2>&1; do
  i=$((i+1))
  if [ "$i" -ge 60 ]; then
    echo "[entrypoint] база не отвечает больше 2 минут" >&2
    exit 1
  fi
  sleep 2
done

echo "[entrypoint] применяю миграции..."
npx prisma migrate deploy

echo "[entrypoint] запускаю приложение"
exec "$@"
