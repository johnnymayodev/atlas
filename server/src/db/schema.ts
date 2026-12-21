import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Activity history shown in the UI ("Recent activity" and per-CT history). */
export const events = sqliteTable("events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ctId: integer("ct_id").notNull(),
  kind: text("kind").notNull(),
  message: text("message").notNull(),
  at: integer("at", { mode: "timestamp_ms" }).notNull(),
});

/**
 * Signed-in sessions. `id` is the SHA-256 (hex) of the cookie's random token,
 * so a leaked DB can't be replayed as a cookie.
 */
export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
});
