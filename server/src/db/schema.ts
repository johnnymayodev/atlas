import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Activity history shown in the UI ("Recent activity" and per-CT history).
 * `ct_id` 0 means the whole host (e.g. a check of every CT).
 */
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

/**
 * Runtime settings persisted from the web UI or host pairing (admin password
 * hash, paired SSH host key, detected self CT). Env vars take precedence.
 */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/**
 * What atlas-ctl last said about each CT in /etc/atlas/cts.conf: recipe,
 * state, free disk, open restore point and last job. Refreshed by Check now
 * and whenever Atlas reads a CT's job status.
 *
 * A CT that isn't in cts.conf gets a row once its disk was shrunk or apt ran in it,
 * for the job and the restore point. So does a VM, for its apt job. Their
 * `recipe` is empty.
 */
export const managedCts = sqliteTable("managed_cts", {
  ctId: integer("ct_id").primaryKey(),
  recipe: text("recipe").notNull(),
  state: text("state").notNull(),
  freeBytes: integer("free_bytes"),
  minFreeGib: integer("min_free_gib"),
  /** The restore point an update would take: snapshot | vzdump */
  restoreMethod: text("restore_method"),
  /** The stack is stopped while the restore point is taken. */
  quiesce: integer("quiesce", { mode: "boolean" }).notNull().default(false),
  restoreKind: text("restore_kind"),
  restoreName: text("restore_name"),
  /** Unix seconds. */
  restoreCreated: integer("restore_created"),
  jobKind: text("job_kind"),
  jobStatus: text("job_status"),
  /** Unix seconds. */
  jobStarted: integer("job_started"),
  jobFinished: integer("job_finished"),
  jobMessage: text("job_message"),
  jobResolution: text("job_resolution"),
  /** `job_started` of the last job whose result was written to `events`. */
  jobLoggedStarted: integer("job_logged_started"),
  seenAt: integer("seen_at", { mode: "timestamp_ms" }).notNull(),
});

/** Containers from the last inventory, with the registry check of each image. */
export const imageChecks = sqliteTable(
  "image_checks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ctId: integer("ct_id").notNull(),
    container: text("container").notNull(),
    image: text("image").notNull(),
    imageId: text("image_id").notNull(),
    containerState: text("container_state").notNull(),
    health: text("health"),
    /** up-to-date | update | pinned | unknown */
    status: text("status").notNull(),
    remoteDigest: text("remote_digest"),
    reason: text("reason"),
    checkedAt: integer("checked_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("image_checks_ct_id").on(t.ctId)],
);
