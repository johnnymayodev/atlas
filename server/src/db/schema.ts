import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Activity history shown in the UI ("Recent activity" and per-CT history). */
export const events = sqliteTable("events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ctId: integer("ct_id").notNull(),
  kind: text("kind").notNull(),
  message: text("message").notNull(),
  at: integer("at", { mode: "timestamp_ms" }).notNull(),
});
