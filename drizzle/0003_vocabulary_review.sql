CREATE TABLE "vocabulary_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"lexeme_id" uuid NOT NULL,
	"word_form_id" uuid,
	"front_text" text NOT NULL,
	"lemma" text NOT NULL,
	"pos" text NOT NULL,
	"discriminator" text NOT NULL,
	"form_key" text,
	"form_tags" jsonb,
	"translation" text NOT NULL,
	"translation_language" text NOT NULL,
	"translation_source" text NOT NULL,
	"note" text,
	"source_query" text,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vocabulary_items_id_user_unique" UNIQUE("id","user_id"),
	CONSTRAINT "vocabulary_items_kind" CHECK (("vocabulary_items"."kind" = 'lemma' AND "vocabulary_items"."word_form_id" IS NULL AND "vocabulary_items"."form_key" IS NULL AND "vocabulary_items"."form_tags" IS NULL) OR ("vocabulary_items"."kind" = 'form' AND "vocabulary_items"."word_form_id" IS NOT NULL AND "vocabulary_items"."form_key" IS NOT NULL AND "vocabulary_items"."form_tags" IS NOT NULL)),
	CONSTRAINT "vocabulary_items_front_text" CHECK (char_length("vocabulary_items"."front_text") BETWEEN 1 AND 100),
	CONSTRAINT "vocabulary_items_lemma" CHECK (char_length("vocabulary_items"."lemma") BETWEEN 1 AND 100),
	CONSTRAINT "vocabulary_items_pos_discriminator" CHECK (("vocabulary_items"."pos" = 'noun' AND "vocabulary_items"."discriminator" IN ('m1', 'm2', 'm3', 'f', 'n', 'pt')) OR ("vocabulary_items"."pos" = 'verb' AND "vocabulary_items"."discriminator" IN ('impf', 'pf', 'biasp')) OR ("vocabulary_items"."pos" IN ('adj', 'adv', 'pron', 'num', 'prep', 'conj', 'part', 'interj', 'phrase') AND "vocabulary_items"."discriminator" = '')),
	CONSTRAINT "vocabulary_items_form_key" CHECK ("vocabulary_items"."form_key" IS NULL OR ("vocabulary_items"."form_key" <> '' AND "vocabulary_items"."form_key" IS NFC NORMALIZED AND "vocabulary_items"."form_key" = lower("vocabulary_items"."form_key") AND "vocabulary_items"."form_key" = btrim("vocabulary_items"."form_key") AND "vocabulary_items"."form_key" !~ '\s\s' AND char_length("vocabulary_items"."form_key") <= 100)),
	CONSTRAINT "vocabulary_items_form_tags" CHECK ("vocabulary_items"."form_tags" IS NULL OR (jsonb_typeof("vocabulary_items"."form_tags") = 'array' AND jsonb_array_length("vocabulary_items"."form_tags") BETWEEN 1 AND 16)),
	CONSTRAINT "vocabulary_items_translation" CHECK (char_length("vocabulary_items"."translation") BETWEEN 1 AND 300 AND btrim("vocabulary_items"."translation") <> ''),
	CONSTRAINT "vocabulary_items_translation_language" CHECK ("vocabulary_items"."translation_language" IN ('ru', 'en', 'uk')),
	CONSTRAINT "vocabulary_items_translation_source" CHECK ("vocabulary_items"."translation_source" IN ('generated', 'edited')),
	CONSTRAINT "vocabulary_items_note" CHECK ("vocabulary_items"."note" IS NULL OR char_length("vocabulary_items"."note") <= 1000),
	CONSTRAINT "vocabulary_items_source_query" CHECK ("vocabulary_items"."source_query" IS NULL OR char_length("vocabulary_items"."source_query") BETWEEN 1 AND 300),
	CONSTRAINT "vocabulary_items_version" CHECK ("vocabulary_items"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "cards" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"vocabulary_item_id" uuid NOT NULL,
	"card_type" text DEFAULT 'recognition' NOT NULL,
	"state" smallint NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"stability" double precision NOT NULL,
	"difficulty" double precision NOT NULL,
	"reps" integer NOT NULL,
	"lapses" integer NOT NULL,
	"learning_step" integer NOT NULL,
	"last_review_at" timestamp with time zone,
	"scheduler_version" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"suspended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cards_id_user_unique" UNIQUE("id","user_id"),
	CONSTRAINT "cards_vocabulary_item_type_unique" UNIQUE("vocabulary_item_id","card_type"),
	CONSTRAINT "cards_card_type" CHECK ("cards"."card_type" IN ('recognition')),
	CONSTRAINT "cards_state" CHECK ("cards"."state" BETWEEN 0 AND 3),
	CONSTRAINT "cards_last_review_at" CHECK (("cards"."state" = 0) = ("cards"."last_review_at" IS NULL)),
	CONSTRAINT "cards_stability" CHECK ("cards"."stability" >= 0),
	CONSTRAINT "cards_difficulty" CHECK ("cards"."difficulty" >= 0),
	CONSTRAINT "cards_reps" CHECK ("cards"."reps" >= 0),
	CONSTRAINT "cards_lapses" CHECK ("cards"."lapses" >= 0),
	CONSTRAINT "cards_learning_step" CHECK ("cards"."learning_step" >= 0),
	CONSTRAINT "cards_scheduler_version" CHECK (length("cards"."scheduler_version") BETWEEN 1 AND 300),
	CONSTRAINT "cards_version" CHECK ("cards"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "review_logs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"card_id" uuid NOT NULL,
	"client_review_id" uuid NOT NULL,
	"card_version" integer NOT NULL,
	"rating" smallint NOT NULL,
	"state_before" smallint NOT NULL,
	"state_after" smallint NOT NULL,
	"due_before" timestamp with time zone NOT NULL,
	"due_after" timestamp with time zone NOT NULL,
	"stability_before" double precision NOT NULL,
	"stability_after" double precision NOT NULL,
	"difficulty_before" double precision NOT NULL,
	"difficulty_after" double precision NOT NULL,
	"learning_step_before" integer NOT NULL,
	"learning_step_after" integer NOT NULL,
	"desired_retention" numeric(3, 2) NOT NULL,
	"reviewed_at" timestamp with time zone NOT NULL,
	"duration_ms" integer,
	"scheduler_version" text NOT NULL,
	CONSTRAINT "review_logs_client_review_unique" UNIQUE("user_id","client_review_id"),
	CONSTRAINT "review_logs_card_version_unique" UNIQUE("card_id","card_version"),
	CONSTRAINT "review_logs_card_version" CHECK ("review_logs"."card_version" >= 1),
	CONSTRAINT "review_logs_rating" CHECK ("review_logs"."rating" BETWEEN 1 AND 4),
	CONSTRAINT "review_logs_state_before" CHECK ("review_logs"."state_before" BETWEEN 0 AND 3),
	CONSTRAINT "review_logs_state_after" CHECK ("review_logs"."state_after" BETWEEN 1 AND 3),
	CONSTRAINT "review_logs_stability" CHECK ("review_logs"."stability_before" >= 0 AND "review_logs"."stability_after" >= 0),
	CONSTRAINT "review_logs_difficulty" CHECK ("review_logs"."difficulty_before" >= 0 AND "review_logs"."difficulty_after" >= 0),
	CONSTRAINT "review_logs_learning_step" CHECK ("review_logs"."learning_step_before" >= 0 AND "review_logs"."learning_step_after" >= 0),
	CONSTRAINT "review_logs_desired_retention" CHECK ("review_logs"."desired_retention" BETWEEN 0.70 AND 0.97),
	CONSTRAINT "review_logs_duration_ms" CHECK ("review_logs"."duration_ms" IS NULL OR "review_logs"."duration_ms" >= 0),
	CONSTRAINT "review_logs_scheduler_version" CHECK (length("review_logs"."scheduler_version") BETWEEN 1 AND 300)
);
--> statement-breakpoint
ALTER TABLE "vocabulary_items" ADD CONSTRAINT "vocabulary_items_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocabulary_items" ADD CONSTRAINT "vocabulary_items_lexeme_id_lexemes_id_fk" FOREIGN KEY ("lexeme_id") REFERENCES "public"."lexemes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocabulary_items" ADD CONSTRAINT "vocabulary_items_word_form_lexeme_fk" FOREIGN KEY ("word_form_id","lexeme_id") REFERENCES "public"."word_forms"("id","lexeme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_vocabulary_item_user_fk" FOREIGN KEY ("vocabulary_item_id","user_id") REFERENCES "public"."vocabulary_items"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_logs" ADD CONSTRAINT "review_logs_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_logs" ADD CONSTRAINT "review_logs_card_user_fk" FOREIGN KEY ("card_id","user_id") REFERENCES "public"."cards"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vocabulary_items_lemma_unique" ON "vocabulary_items" USING btree ("user_id","lexeme_id") WHERE kind = 'lemma';--> statement-breakpoint
CREATE UNIQUE INDEX "vocabulary_items_form_unique" ON "vocabulary_items" USING btree ("user_id","lexeme_id","form_key") WHERE kind = 'form';--> statement-breakpoint
CREATE INDEX "vocabulary_items_user_created_idx" ON "vocabulary_items" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "cards_user_due_idx" ON "cards" USING btree ("user_id","due_at") WHERE suspended_at IS NULL;--> statement-breakpoint
CREATE INDEX "review_logs_user_reviewed_idx" ON "review_logs" USING btree ("user_id","reviewed_at");--> statement-breakpoint
CREATE INDEX "review_logs_card_reviewed_idx" ON "review_logs" USING btree ("card_id","reviewed_at");