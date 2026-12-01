CREATE TABLE "crm_links" (
	"kind" text NOT NULL,
	"seatiko_id" text NOT NULL,
	"twenty_id" text NOT NULL,
	"hash" text DEFAULT '' NOT NULL,
	"synced_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_links_kind_seatiko_id_pk" PRIMARY KEY("kind","seatiko_id")
);
