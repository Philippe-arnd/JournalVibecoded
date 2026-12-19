// The journal sections, in one place: routes and the encryption migration derive their column
// lists from these maps, so adding or renaming a section is one edit here (plus schema.ts).

// Text columns encrypted at rest (Drizzle key -> client/body field name).
export const TEXT_FIELDS = {
    professionalRecap: "professional_recap",
    personalRecap: "personal_recap",
    learningReflections: "learning_reflections",
    gratitude: "gratitude",
    aiFeedback: "ai_feedback",
    aiCitedEntries: "ai_cited_entries",
} as const;
export type TextColumn = keyof typeof TEXT_FIELDS;
export const TEXT_COLUMNS = Object.keys(TEXT_FIELDS) as TextColumn[];

// Audio sections (client field name, also the `entry_audio.section` value) -> the legacy
// `entries` column that held recordings as encrypted data URLs before entry_audio.
export const AUDIO_SECTIONS = {
    professional_recap_audio: "professionalRecapAudio",
    personal_recap_audio: "personalRecapAudio",
    learning_reflections_audio: "learningReflectionsAudio",
    gratitude_audio: "gratitudeAudio",
} as const;
export type AudioSection = keyof typeof AUDIO_SECTIONS;
export type LegacyAudioColumn = (typeof AUDIO_SECTIONS)[AudioSection];
export const AUDIO_SECTION_NAMES = Object.keys(AUDIO_SECTIONS) as AudioSection[];

export const isAudioSection = (value: unknown): value is AudioSection =>
    typeof value === "string" && Object.prototype.hasOwnProperty.call(AUDIO_SECTIONS, value);
