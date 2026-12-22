import { z } from 'zod'

export const aiDocumentationTopic = z.enum([
  'nesso',
  'guide',
  'data',
  'ai',
  'plugin',
  'plugin-example',
  'schema',
  'concept-map',
  'knowledge-graph',
  'ui',
])

export type AiDocumentation = Readonly<Record<z.infer<typeof aiDocumentationTopic>, string>>
