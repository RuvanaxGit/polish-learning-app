CREATE TABLE "content_reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"reason" text,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_reports_target_type" CHECK ("content_reports"."target_type" IN ('lexeme', 'word_form', 'translation', 'details')),
	CONSTRAINT "content_reports_target_id" CHECK (length("content_reports"."target_id") BETWEEN 1 AND 200),
	CONSTRAINT "content_reports_reason" CHECK ("content_reports"."reason" IS NULL OR char_length("content_reports"."reason") <= 500),
	CONSTRAINT "content_reports_status" CHECK ("content_reports"."status" IN ('open', 'resolved', 'dismissed'))
);
--> statement-breakpoint
CREATE TABLE "lexeme_translations" (
	"lexeme_id" uuid NOT NULL,
	"language" text NOT NULL,
	"short_translation" text NOT NULL,
	"source" text NOT NULL,
	"source_version" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"invalidated_at" timestamp with time zone,
	"llm_cache_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lexeme_translations_pk" PRIMARY KEY("lexeme_id","language"),
	CONSTRAINT "lexeme_translations_language" CHECK ("lexeme_translations"."language" IN ('ru', 'en', 'uk')),
	CONSTRAINT "lexeme_translations_text" CHECK (char_length("lexeme_translations"."short_translation") BETWEEN 1 AND 300),
	CONSTRAINT "lexeme_translations_source" CHECK ("lexeme_translations"."source" IN ('llm', 'dictionary', 'user')),
	CONSTRAINT "lexeme_translations_source_version" CHECK (length("lexeme_translations"."source_version") BETWEEN 1 AND 100),
	CONSTRAINT "lexeme_translations_revision" CHECK ("lexeme_translations"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "lexemes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"lemma" text NOT NULL,
	"lemma_key" text NOT NULL,
	"pos" text NOT NULL,
	"discriminator" text DEFAULT '' NOT NULL,
	"source" text NOT NULL,
	"source_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lexemes_identity_unique" UNIQUE("lemma_key","pos","discriminator"),
	CONSTRAINT "lexemes_lemma" CHECK (char_length("lexemes"."lemma") BETWEEN 1 AND 100),
	CONSTRAINT "lexemes_lemma_key" CHECK ("lexemes"."lemma_key" <> '' AND "lexemes"."lemma_key" IS NFC NORMALIZED AND "lexemes"."lemma_key" = lower("lexemes"."lemma_key") AND "lexemes"."lemma_key" = btrim("lexemes"."lemma_key") AND "lexemes"."lemma_key" !~ '\s\s' AND char_length("lexemes"."lemma_key") <= 100),
	CONSTRAINT "lexemes_pos" CHECK ("lexemes"."pos" IN ('noun', 'verb', 'adj', 'adv', 'pron', 'num', 'prep', 'conj', 'part', 'interj', 'phrase')),
	CONSTRAINT "lexemes_pos_discriminator" CHECK (("lexemes"."pos" = 'noun' AND "lexemes"."discriminator" IN ('m1', 'm2', 'm3', 'f', 'n', 'pt')) OR ("lexemes"."pos" = 'verb' AND "lexemes"."discriminator" IN ('impf', 'pf', 'biasp')) OR ("lexemes"."pos" NOT IN ('noun', 'verb') AND "lexemes"."discriminator" = '')),
	CONSTRAINT "lexemes_source" CHECK ("lexemes"."source" IN ('llm', 'dictionary', 'user')),
	CONSTRAINT "lexemes_source_version" CHECK (length("lexemes"."source_version") BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "morph_lookup_results" (
	"morph_lookup_id" uuid NOT NULL,
	"rank" smallint NOT NULL,
	"word_form_id" uuid NOT NULL,
	CONSTRAINT "morph_lookup_results_pk" PRIMARY KEY("morph_lookup_id","rank"),
	CONSTRAINT "morph_lookup_results_word_form_unique" UNIQUE("morph_lookup_id","word_form_id"),
	CONSTRAINT "morph_lookup_results_rank" CHECK ("morph_lookup_results"."rank" BETWEEN 0 AND 15)
);
--> statement-breakpoint
CREATE TABLE "morph_lookups" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"form_key" text NOT NULL,
	"provider" text NOT NULL,
	"provider_version" text NOT NULL,
	"is_polish" boolean NOT NULL,
	"suggestion" text,
	"revision" integer DEFAULT 0 NOT NULL,
	"invalidated_at" timestamp with time zone,
	"llm_cache_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "morph_lookups_identity_unique" UNIQUE("form_key","provider","provider_version"),
	CONSTRAINT "morph_lookups_form_key" CHECK ("morph_lookups"."form_key" <> '' AND "morph_lookups"."form_key" IS NFC NORMALIZED AND "morph_lookups"."form_key" = lower("morph_lookups"."form_key") AND "morph_lookups"."form_key" = btrim("morph_lookups"."form_key") AND "morph_lookups"."form_key" !~ '\s\s' AND char_length("morph_lookups"."form_key") <= 100),
	CONSTRAINT "morph_lookups_provider" CHECK (length("morph_lookups"."provider") BETWEEN 1 AND 50),
	CONSTRAINT "morph_lookups_provider_version" CHECK (length("morph_lookups"."provider_version") BETWEEN 1 AND 100),
	CONSTRAINT "morph_lookups_suggestion" CHECK ("morph_lookups"."suggestion" IS NULL OR char_length("morph_lookups"."suggestion") BETWEEN 1 AND 100),
	CONSTRAINT "morph_lookups_revision" CHECK ("morph_lookups"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "word_forms" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"lexeme_id" uuid NOT NULL,
	"form" text NOT NULL,
	"form_key" text NOT NULL,
	"tags" jsonb NOT NULL,
	"tag_key" text NOT NULL,
	"source" text NOT NULL,
	"source_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "word_forms_identity_unique" UNIQUE("lexeme_id","form_key","tag_key"),
	CONSTRAINT "word_forms_id_lexeme_unique" UNIQUE("id","lexeme_id"),
	CONSTRAINT "word_forms_form" CHECK (char_length("word_forms"."form") BETWEEN 1 AND 100),
	CONSTRAINT "word_forms_form_key" CHECK ("word_forms"."form_key" <> '' AND "word_forms"."form_key" IS NFC NORMALIZED AND "word_forms"."form_key" = lower("word_forms"."form_key") AND "word_forms"."form_key" = btrim("word_forms"."form_key") AND "word_forms"."form_key" !~ '\s\s' AND char_length("word_forms"."form_key") <= 100),
	CONSTRAINT "word_forms_tags_object" CHECK (jsonb_typeof("word_forms"."tags") = 'object'),
	CONSTRAINT "word_forms_tag_key" CHECK ("word_forms"."tag_key" ~ '^((verbForm|case|number|gender|person|tense|mood|degree)=[a-z0-9]+(\|(verbForm|case|number|gender|person|tense|mood|degree)=[a-z0-9]+)*)?$'),
	CONSTRAINT "word_forms_source" CHECK ("word_forms"."source" IN ('llm', 'dictionary', 'user')),
	CONSTRAINT "word_forms_source_version" CHECK (length("word_forms"."source_version") BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "llm_cache" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cache_key" text NOT NULL,
	"feature" text NOT NULL,
	"prompt_version" text NOT NULL,
	"model" text NOT NULL,
	"target_language" text,
	"input" jsonb NOT NULL,
	"output" jsonb NOT NULL,
	"is_negative" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"invalidated_at" timestamp with time zone,
	CONSTRAINT "llm_cache_key_sha256" CHECK ("llm_cache"."cache_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "llm_cache_feature" CHECK ("llm_cache"."feature" IN ('lookup', 'short_translation', 'details')),
	CONSTRAINT "llm_cache_target_language" CHECK ("llm_cache"."target_language" IS NULL OR "llm_cache"."target_language" IN ('ru', 'en', 'uk')),
	CONSTRAINT "llm_cache_prompt_version" CHECK (length("llm_cache"."prompt_version") BETWEEN 1 AND 100),
	CONSTRAINT "llm_cache_model" CHECK (length("llm_cache"."model") BETWEEN 1 AND 100),
	CONSTRAINT "llm_cache_invalidated_after_created" CHECK ("llm_cache"."invalidated_at" IS NULL OR "llm_cache"."invalidated_at" >= "llm_cache"."created_at")
);
--> statement-breakpoint
CREATE TABLE "llm_usage" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid,
	"feature" text NOT NULL,
	"quota_bucket" text NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"cache_key" text,
	"status" text NOT NULL,
	"estimated_tokens" integer NOT NULL,
	"estimated_cost_micro_usd" bigint NOT NULL,
	"charged_tokens" integer NOT NULL,
	"charged_cost_micro_usd" bigint NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"cached_input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer,
	"error_code" text,
	"created_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "llm_usage_feature" CHECK ("llm_usage"."feature" IN ('lookup', 'short_translation', 'details')),
	CONSTRAINT "llm_usage_quota_bucket" CHECK ("llm_usage"."quota_bucket" IN ('lookup', 'details')),
	CONSTRAINT "llm_usage_status" CHECK ("llm_usage"."status" IN ('reserved', 'succeeded', 'failed', 'cache_hit', 'deduplicated', 'refused_quota', 'refused_budget', 'refused_disabled', 'abandoned')),
	CONSTRAINT "llm_usage_model" CHECK (length("llm_usage"."model") BETWEEN 1 AND 100),
	CONSTRAINT "llm_usage_prompt_version" CHECK (length("llm_usage"."prompt_version") BETWEEN 1 AND 100),
	CONSTRAINT "llm_usage_cache_key_sha256" CHECK ("llm_usage"."cache_key" IS NULL OR "llm_usage"."cache_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "llm_usage_non_negative" CHECK ("llm_usage"."estimated_tokens" >= 0 AND "llm_usage"."estimated_cost_micro_usd" >= 0 AND "llm_usage"."charged_tokens" >= 0 AND "llm_usage"."charged_cost_micro_usd" >= 0 AND "llm_usage"."input_tokens" >= 0 AND "llm_usage"."cached_input_tokens" >= 0 AND "llm_usage"."output_tokens" >= 0 AND ("llm_usage"."latency_ms" IS NULL OR "llm_usage"."latency_ms" >= 0)),
	CONSTRAINT "llm_usage_cached_within_input" CHECK ("llm_usage"."cached_input_tokens" <= "llm_usage"."input_tokens"),
	CONSTRAINT "llm_usage_unsettled_charged_estimate" CHECK ("llm_usage"."status" NOT IN ('reserved', 'abandoned') OR ("llm_usage"."charged_tokens" = "llm_usage"."estimated_tokens" AND "llm_usage"."charged_cost_micro_usd" = "llm_usage"."estimated_cost_micro_usd")),
	CONSTRAINT "llm_usage_uncounted_zero" CHECK ("llm_usage"."status" NOT IN ('cache_hit', 'deduplicated', 'refused_quota', 'refused_budget', 'refused_disabled') OR ("llm_usage"."charged_tokens" = 0 AND "llm_usage"."charged_cost_micro_usd" = 0)),
	CONSTRAINT "llm_usage_finished" CHECK (("llm_usage"."status" = 'reserved') = ("llm_usage"."finished_at" IS NULL)),
	CONSTRAINT "llm_usage_finished_after_created" CHECK ("llm_usage"."finished_at" IS NULL OR "llm_usage"."finished_at" >= "llm_usage"."created_at"),
	CONSTRAINT "llm_usage_error_code" CHECK ("llm_usage"."error_code" IS NULL OR length("llm_usage"."error_code") BETWEEN 1 AND 100)
);
--> statement-breakpoint
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lexeme_translations" ADD CONSTRAINT "lexeme_translations_lexeme_id_lexemes_id_fk" FOREIGN KEY ("lexeme_id") REFERENCES "public"."lexemes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lexeme_translations" ADD CONSTRAINT "lexeme_translations_llm_cache_id_llm_cache_id_fk" FOREIGN KEY ("llm_cache_id") REFERENCES "public"."llm_cache"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "morph_lookup_results" ADD CONSTRAINT "morph_lookup_results_morph_lookup_id_morph_lookups_id_fk" FOREIGN KEY ("morph_lookup_id") REFERENCES "public"."morph_lookups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "morph_lookup_results" ADD CONSTRAINT "morph_lookup_results_word_form_id_word_forms_id_fk" FOREIGN KEY ("word_form_id") REFERENCES "public"."word_forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "morph_lookups" ADD CONSTRAINT "morph_lookups_llm_cache_id_llm_cache_id_fk" FOREIGN KEY ("llm_cache_id") REFERENCES "public"."llm_cache"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "word_forms" ADD CONSTRAINT "word_forms_lexeme_id_lexemes_id_fk" FOREIGN KEY ("lexeme_id") REFERENCES "public"."lexemes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_usage" ADD CONSTRAINT "llm_usage_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "content_reports_open_unique" ON "content_reports" USING btree ("user_id","target_type","target_id") WHERE status = 'open';--> statement-breakpoint
CREATE INDEX "content_reports_status_created_idx" ON "content_reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "morph_lookup_results_word_form_idx" ON "morph_lookup_results" USING btree ("word_form_id");--> statement-breakpoint
CREATE INDEX "word_forms_form_key_idx" ON "word_forms" USING btree ("form_key");--> statement-breakpoint
CREATE UNIQUE INDEX "llm_cache_active_key_unique" ON "llm_cache" USING btree ("cache_key") WHERE invalidated_at IS NULL;--> statement-breakpoint
CREATE INDEX "llm_usage_user_created_idx" ON "llm_usage" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "llm_usage_created_idx" ON "llm_usage" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "llm_usage_reserved_created_idx" ON "llm_usage" USING btree ("created_at") WHERE status = 'reserved';