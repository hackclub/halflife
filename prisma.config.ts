import { defineConfig as definePostgresConfig, postgres18, postgresDriver } from "@prisma/orm-postgres/config"
import { definePrismaConfig } from "prisma/config"

// Prisma 8 config: the contract in prisma/contract.prisma is the schema of record.
export default definePrismaConfig({
	orm: definePostgresConfig({
		contract: { path: "prisma/contract.prisma", requiredCapabilities: [...postgres18, ...postgresDriver] },
		db: { connection: process.env.DATABASE_URL },
		migrations: { dir: "migrations" },
		output: "src/app/generated/prisma8",
	}),
})
