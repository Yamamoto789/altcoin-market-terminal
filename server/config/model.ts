import { resolveModelConfig } from './modelSettings.ts'
export type * from './modelSettings.ts'

export const modelConfig = resolveModelConfig(process.env)
