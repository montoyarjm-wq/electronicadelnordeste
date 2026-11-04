CREATE TABLE "catalog" (
	"id" text PRIMARY KEY,
	"products" jsonb NOT NULL,
	"categories" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL
);
