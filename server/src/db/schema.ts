import { pgTable, text, timestamp, boolean, uuid, date, unique, customType } from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
    dataType: () => "bytea",
});

// Auth Tables
export const user = pgTable("user", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	email: text("email").notNull().unique(),
	emailVerified: boolean("email_verified").notNull(),
	image: text("image"),
	createdAt: timestamp("created_at").notNull(),
	updatedAt: timestamp("updated_at").notNull(),
});

export const session = pgTable("session", {
        id: text("id").primaryKey(),
        expiresAt: timestamp("expires_at").notNull(),
        token: text("token").notNull().unique(),
        ipAddress: text("ip_address"),
        userAgent: text("user_agent"),
        userId: text("user_id").notNull().references(() => user.id),
        createdAt: timestamp("created_at").notNull(),
        updatedAt: timestamp("updated_at").notNull(),
});
export const account = pgTable("account", {
        id: text("id").primaryKey(),
        accountId: text("account_id").notNull(),
        providerId: text("provider_id").notNull(),
        // Added for better-auth 1.7 (account identity scoping): sign-in now
        // matches accounts on (providerId, issuer, accountId), not providerId
        // alone. Nullable here on purpose — see backfill-account-issuer.ts,
        // which populates existing rows on every boot before the server
        // starts accepting traffic; a NOT NULL push against a live table
        // would otherwise prompt for a default and hang the deploy.
        issuer: text("issuer"),
        userId: text("user_id").notNull().references(() => user.id),
        accessToken: text("access_token"),
        refreshToken: text("refresh_token"),
        idToken: text("id_token"),
        expiresAt: timestamp("expires_at"),
        // Required by better-auth >= 1.7.3, which validates the Drizzle schema
        // at init and rejects auth requests on mismatch. Nullable so the boot
        // `drizzle-kit push` adds them without prompting.
        accessTokenExpiresAt: timestamp("access_token_expires_at"),
        refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
        scope: text("scope"),
        password: text("password"),
        createdAt: timestamp("created_at").notNull(),
        updatedAt: timestamp("updated_at").notNull(),
});
export const verification = pgTable("verification", {
	id: text("id").primaryKey(),
	identifier: text("identifier").notNull(),
	value: text("value").notNull(),
	expiresAt: timestamp("expires_at").notNull(),
	createdAt: timestamp("created_at"),
	updatedAt: timestamp("updated_at"),
});

// Application Tables
export const entries = pgTable("entries", {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").notNull().references(() => user.id),
    entryDate: date("entry_date").notNull(),
    professionalRecap: text("professional_recap"),
    professionalRecapAudio: text("professional_recap_audio"),
    personalRecap: text("personal_recap"),
    personalRecapAudio: text("personal_recap_audio"),
    learningReflections: text("learning_reflections"),
    learningReflectionsAudio: text("learning_reflections_audio"),
    gratitude: text("gratitude"),
    gratitudeAudio: text("gratitude_audio"),
    aiFeedback: text("ai_feedback"),
    aiCitedEntries: text("ai_cited_entries"), // Encrypted JSON string
    completed: boolean("completed").default(false),
    updatedAt: timestamp("updated_at").defaultNow(),
    createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
    unq: unique().on(t.userId, t.entryDate),
}));

// Voice notes, one row per (day, section). Stored apart from `entries` so listing entries never
// reads audio, and as binary: the client encrypts the raw recording (AES-GCM) and the server only
// ever sees opaque bytes. Keyed by date, not entry id, so a recording can be saved before the
// entry row exists. Legacy recordings still live in entries.*_audio (encrypted base64 data URLs)
// until they are re-recorded or migrated by the client on first playback.
export const entryAudio = pgTable("entry_audio", {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").notNull().references(() => user.id),
    entryDate: date("entry_date").notNull(),
    section: text("section").notNull(),
    data: bytea("data").notNull(),
    updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
    unq: unique().on(t.userId, t.entryDate, t.section),
}));

export const milestones = pgTable("milestones", {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").notNull().references(() => user.id),
    milestoneType: text("milestone_type").notNull(),
    achievedAt: timestamp("achieved_at").defaultNow(),
});

