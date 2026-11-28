import { pgTable, text, jsonb, integer, serial, boolean, timestamp, doublePrecision, index } from 'drizzle-orm/pg-core';

export type StoreSettings = {
  whatsapp?: string; instagram?: string; facebook?: string; tiktok?: string; email?: string;
  rateMode?: 'auto' | 'manual'; rateManual?: number; rateMarkup?: number;
  design?: Record<string, unknown>;
};

export const catalog = pgTable('catalog', {
  id: text().primaryKey(),
  products: jsonb().notNull().$type<Record<string, unknown>[]>(),
  categories: jsonb().notNull().$type<{ name: string; subcategories: string[] }[]>(),
  revision: integer().notNull().default(1),
  settings: jsonb().notNull().default({}).$type<StoreSettings>(),
});

// Datos que nunca se envían al público (por ejemplo, el código de acceso mayorista).
export const privateSettings = pgTable('private_settings', {
  id: text().primaryKey(),
  wholesaleCode: text('wholesale_code').notNull(),
});

export const wholesaleUsers = pgTable('wholesale_users', {
  id: serial().primaryKey(),
  nickname: text().notNull(),
  nicknameKey: text('nickname_key').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  active: boolean().notNull().default(true),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
});

export type OrderItem = { id: number; title: string; gb: string; color: string; quantity: number; unitPrice: number };

export const orders = pgTable('orders', {
  id: serial().primaryKey(),
  code: text().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  status: text().notNull().default('nuevo'),
  customerType: text('customer_type').notNull().default('minorista'),
  wholesaleUserId: integer('wholesale_user_id').references(() => wholesaleUsers.id, { onDelete: 'set null' }),
  nickname: text(),
  items: jsonb().notNull().$type<OrderItem[]>(),
  totalUsd: doublePrecision('total_usd').notNull(),
  exchangeRate: doublePrecision('exchange_rate').notNull(),
  currency: text().notNull(),
  province: text().notNull().default(''),
  locality: text().notNull().default(''),
}, (t) => [index('orders_created_at_idx').on(t.createdAt)]);
