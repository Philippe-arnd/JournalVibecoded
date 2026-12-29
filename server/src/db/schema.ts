import { bigint, bigserial, boolean, customType, date, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";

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
	// Tokens and applications work only while their owner keeps this on (v1/tokens.ts). Not a better-auth field.
	externalAccess: boolean("external_access").default(false).notNull(),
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
// reads audio, and as binary, sealed by the server (crypto/entryCrypto.ts, 0x81 | AES-256-GCM).
// Keyed by date, not entry id, so a recording can be saved before the entry row exists. Legacy
// recordings in entries.*_audio (encrypted base64 data URLs) are moved here by the boot migration
// (scripts/migrate-encryption.ts) and read on the fly until then.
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


// Personal access tokens (@better-auth/api-key). `key` is a hash: the token itself is shown once,
// at creation. better-auth needs the owner's column to be called referenceId.
export const apikey = pgTable("apikey", {
    id: text("id").primaryKey(),
    configId: text("config_id").notNull().default("default"),
    name: text("name"),
    start: text("start"),
    referenceId: text("reference_id").notNull().references(() => user.id),
    prefix: text("prefix"),
    key: text("key").notNull(),
    refillInterval: integer("refill_interval"),
    refillAmount: integer("refill_amount"),
    lastRefillAt: timestamp("last_refill_at"),
    enabled: boolean("enabled").default(true),
    rateLimitEnabled: boolean("rate_limit_enabled").default(true),
    rateLimitTimeWindow: integer("rate_limit_time_window"),
    rateLimitMax: integer("rate_limit_max"),
    requestCount: integer("request_count").default(0),
    remaining: integer("remaining"),
    lastRequest: timestamp("last_request"),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
    permissions: text("permissions"),
    metadata: text("metadata"),
}, (t) => [index("apikey_reference_id_idx").on(t.referenceId), index("apikey_key_idx").on(t.key)]);

// What tokens and agents did, for the user to read: when, who, which days. Never content.
// Kept ACTIVITY_DAYS (entries/maintenance.ts).
export const activity = pgTable("activity", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: text("user_id").notNull().references(() => user.id),
    at: timestamp("at", { precision: 3 }).notNull().defaultNow(),
    channel: text("channel").notNull(), // web, token or mcp
    tokenId: text("token_id"),
    tokenName: text("token_name"), // copied: it outlives the token
    client: text("client"), // what the client says it is
    action: text("action").notNull(), // read, create, append, update, delete, undo
    dateFrom: date("date_from").notNull(),
    dateTo: date("date_to").notNull(),
    count: integer("count").notNull(),
    // For a write: the entry's updatedAt once done, and when it was undone.
    resultAt: timestamp("result_at", { precision: 3 }),
    undoneAt: timestamp("undone_at", { precision: 3 }),
    // Idempotency key of an append: the same one never writes twice.
    requestKey: text("request_key"),
}, (t) => [index("activity_user_id_id_idx").on(t.userId, t.id), uniqueIndex("activity_request_key_idx").on(t.userId, t.requestKey)]);

// The text of a section just before a write listed in `activity`, encrypted like the entry.
export const entryVersions = pgTable("entry_versions", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: text("user_id").notNull().references(() => user.id),
    activityId: bigint("activity_id", { mode: "number" }).notNull().references(() => activity.id, { onDelete: "cascade" }),
    entryDate: date("entry_date").notNull(),
    section: text("section").notNull(), // a TextColumn
    content: text("content"),
}, (t) => [index("entry_versions_day_idx").on(t.userId, t.entryDate, t.id), index("entry_versions_activity_idx").on(t.activityId)]);

// Deleted days, for TRASH_DAYS. Moved out of `entries` rather than flagged there: no reader can
// show one by mistake, and the day is free to be written again.
export const deletedEntries = pgTable("deleted_entries", {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").notNull().references(() => user.id),
    entryDate: date("entry_date").notNull(),
    deletedAt: timestamp("deleted_at", { precision: 3 }).notNull().defaultNow(),
    activityId: bigint("activity_id", { mode: "number" }),
    entry: jsonb("entry"), // the row of `entries`, texts still encrypted; null: recordings only
}, (t) => [index("deleted_entries_user_id_idx").on(t.userId, t.deletedAt)]);

export const deletedAudio = pgTable("deleted_audio", {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").notNull().references(() => user.id),
    deletedEntryId: uuid("deleted_entry_id").notNull().references(() => deletedEntries.id, { onDelete: "cascade" }),
    section: text("section").notNull(),
    data: bytea("data").notNull(),
}, (t) => [index("deleted_audio_entry_idx").on(t.deletedEntryId)]);

// "Connect an application" (src/oauth.ts): tables of better-auth"s OAuth
// plugins. The names and fields are theirs: compare with
// @better-auth/oauth-provider when updating it. Clients describe themselves
// with a public document (CIMD); nothing here is a secret in clear.
export const jwks = pgTable("jwks", {
    id: text("id").primaryKey(),
    publicKey: text("public_key").notNull(),
    privateKey: text("private_key").notNull(), // encrypted with BETTER_AUTH_SECRET
    createdAt: timestamp("created_at").notNull(),
    expiresAt: timestamp("expires_at"),
    alg: text("alg"),
    crv: text("crv"),
});

export const oauthClient = pgTable(
    "oauth_client",
    {
        id: text("id").primaryKey(),
        clientId: text("client_id").notNull().unique(),
        clientSecret: text("client_secret"),
        clientDiscoveryId: text("client_discovery_id"),
        disabled: boolean("disabled").default(false),
        skipConsent: boolean("skip_consent"),
        enableEndSession: boolean("enable_end_session"),
        subjectType: text("subject_type"),
        scopes: text("scopes").array(),
        clientCredentialsScopes: text("client_credentials_scopes").array().default([]),
        userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
        createdAt: timestamp("created_at"),
        updatedAt: timestamp("updated_at"),
        name: text("name"),
        uri: text("uri"),
        icon: text("icon"),
        contacts: text("contacts").array(),
        tos: text("tos"),
        policy: text("policy"),
        softwareId: text("software_id"),
        softwareVersion: text("software_version"),
        softwareStatement: text("software_statement"),
        redirectUris: text("redirect_uris").array().notNull(),
        postLogoutRedirectUris: text("post_logout_redirect_uris").array(),
        backchannelLogoutUri: text("backchannel_logout_uri"),
        backchannelLogoutSessionRequired: boolean("backchannel_logout_session_required"),
        tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
        applicationType: text("application_type"),
        jwks: text("jwks"),
        jwksUri: text("jwks_uri"),
        grantTypes: text("grant_types").array(),
        responseTypes: text("response_types").array(),
        requirePKCE: boolean("require_pkce"),
        dpopBoundAccessTokens: boolean("dpop_bound_access_tokens").default(false),
        referenceId: text("reference_id"),
        metadata: jsonb("metadata"),
    },
    (t) => [index("oauth_client_user_id_idx").on(t.userId)]
);

export const oauthResource = pgTable("oauth_resource", {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull().unique(),
    name: text("name").notNull(),
    accessTokenTtl: integer("access_token_ttl"),
    refreshTokenTtl: integer("refresh_token_ttl"),
    signingAlgorithm: text("signing_algorithm"),
    signingKeyId: text("signing_key_id"),
    allowedScopes: text("allowed_scopes").array(),
    customClaims: jsonb("custom_claims"),
    dpopBoundAccessTokensRequired: boolean("dpop_bound_access_tokens_required").default(false),
    disabled: boolean("disabled").default(false),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
    policyVersion: integer("policy_version").default(1),
    metadata: jsonb("metadata"),
});

const clientRef = () =>
    text("client_id")
        .notNull()
        .references(() => oauthClient.clientId, { onDelete: "cascade" });

export const oauthClientResource = pgTable(
    "oauth_client_resource",
    {
        id: text("id").primaryKey(),
        clientId: clientRef(),
        resourceId: text("resource_id")
            .notNull()
            .references(() => oauthResource.identifier, { onDelete: "cascade" }),
        metadata: jsonb("metadata"),
        createdAt: timestamp("created_at"),
    },
    (t) => [
        uniqueIndex("oauth_client_resource_pair_idx").on(t.clientId, t.resourceId),
        index("oauth_client_resource_resource_id_idx").on(t.resourceId),
    ]
);

export const oauthRefreshToken = pgTable(
    "oauth_refresh_token",
    {
        id: text("id").primaryKey(),
        token: text("token").notNull().unique(), // a hash
        clientId: clientRef(),
        sessionId: text("session_id").references(() => session.id, { onDelete: "set null" }),
        userId: text("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        referenceId: text("reference_id"),
        authorizationCodeId: text("authorization_code_id"),
        resources: text("resources").array(),
        requestedUserInfoClaims: text("requested_user_info_claims").array(),
        expiresAt: timestamp("expires_at"),
        createdAt: timestamp("created_at"),
        revoked: timestamp("revoked"),
        rotatedAt: timestamp("rotated_at"),
        rotationReplayResponse: text("rotation_replay_response"),
        rotationReplayExpiresAt: timestamp("rotation_replay_expires_at"),
        authTime: timestamp("auth_time"),
        confirmation: jsonb("confirmation"),
        scopes: text("scopes").array().notNull(),
    },
    (t) => [
        index("oauth_refresh_token_client_id_idx").on(t.clientId),
        index("oauth_refresh_token_session_id_idx").on(t.sessionId),
        index("oauth_refresh_token_user_id_idx").on(t.userId),
        index("oauth_refresh_token_code_id_idx").on(t.authorizationCodeId),
    ]
);

export const oauthAccessToken = pgTable(
    "oauth_access_token",
    {
        id: text("id").primaryKey(),
        token: text("token").unique(),
        clientId: clientRef(),
        sessionId: text("session_id").references(() => session.id, { onDelete: "set null" }),
        userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
        referenceId: text("reference_id"),
        authorizationCodeId: text("authorization_code_id"),
        resources: text("resources").array(),
        requestedUserInfoClaims: text("requested_user_info_claims").array(),
        refreshId: text("refresh_id").references(() => oauthRefreshToken.id, { onDelete: "cascade" }),
        expiresAt: timestamp("expires_at"),
        createdAt: timestamp("created_at"),
        revoked: timestamp("revoked"),
        confirmation: jsonb("confirmation"),
        scopes: text("scopes").array().notNull(),
    },
    (t) => [
        index("oauth_access_token_client_id_idx").on(t.clientId),
        index("oauth_access_token_session_id_idx").on(t.sessionId),
        index("oauth_access_token_user_id_idx").on(t.userId),
        index("oauth_access_token_refresh_id_idx").on(t.refreshId),
        index("oauth_access_token_code_id_idx").on(t.authorizationCodeId),
    ]
);

// What a person allowed. Checked on every MCP request: deleting it cuts the
// application off at once, whatever tokens it still holds.
export const oauthConsent = pgTable(
    "oauth_consent",
    {
        id: text("id").primaryKey(),
        clientId: clientRef(),
        userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
        referenceId: text("reference_id"),
        resources: text("resources").array(),
        requestedUserInfoClaims: text("requested_user_info_claims").array(),
        scopes: text("scopes").array().notNull(),
        createdAt: timestamp("created_at"),
        updatedAt: timestamp("updated_at"),
    },
    (t) => [
        index("oauth_consent_client_id_idx").on(t.clientId),
        index("oauth_consent_user_id_idx").on(t.userId),
    ]
);

export const oauthClientAssertion = pgTable("oauth_client_assertion", {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at").notNull(),
});

/** Tables under row level security: apply-rls-prod.ts, test-rls.ts and check-backup.ts read this. */
export const RLS_TABLES = ["entries", "milestones", "entry_audio", "activity", "entry_versions", "deleted_entries", "deleted_audio"] as const;
