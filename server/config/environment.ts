import { existsSync } from 'node:fs'

// Load before any module reads process.env. Explicit process settings win.
if (existsSync('.env')) process.loadEnvFile('.env')
