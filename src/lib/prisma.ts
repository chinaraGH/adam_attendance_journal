import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient | undefined };

export const prisma = globalForPrisma.prisma ?? new PrismaClient();

// Один клиент на процесс сервера, чтобы не открывать лишние подключения к базе.
globalForPrisma.prisma = prisma;
