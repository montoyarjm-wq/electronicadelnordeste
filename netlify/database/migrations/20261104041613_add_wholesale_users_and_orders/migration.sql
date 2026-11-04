CREATE TABLE "orders" (
	"id" serial PRIMARY KEY,
	"code" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'nuevo' NOT NULL,
	"customer_type" text DEFAULT 'minorista' NOT NULL,
	"wholesale_user_id" integer,
	"nickname" text,
	"items" jsonb NOT NULL,
	"total_usd" double precision NOT NULL,
	"exchange_rate" double precision NOT NULL,
	"currency" text NOT NULL,
	"province" text DEFAULT '' NOT NULL,
	"locality" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "private_settings" (
	"id" text PRIMARY KEY,
	"wholesale_code" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wholesale_users" (
	"id" serial PRIMARY KEY,
	"nickname" text NOT NULL,
	"nickname_key" text NOT NULL UNIQUE,
	"password_hash" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_login_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "orders_created_at_idx" ON "orders" ("created_at");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_wholesale_user_id_wholesale_users_id_fkey" FOREIGN KEY ("wholesale_user_id") REFERENCES "wholesale_users"("id") ON DELETE SET NULL;