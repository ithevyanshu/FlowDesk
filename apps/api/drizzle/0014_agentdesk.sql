ALTER TABLE "organisations" ALTER COLUMN "virtual_agent" SET DEFAULT '{"enabled":true,"name":"AgentDesk","greeting":"","agentId":null}'::jsonb;--> statement-breakpoint
UPDATE "organisations" SET "virtual_agent" = jsonb_set("virtual_agent", '{name}', '"AgentDesk"') WHERE "virtual_agent"->>'name' = 'Virtual Agent';
