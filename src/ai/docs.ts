import type { AiDocumentation } from '@nesso-how/ai'
import nesso from '../../README.md?raw'
import guide from '../../docs/guide.md?raw'
import data from '../../docs/data.md?raw'
import ai from '../../packages/ai/README.md?raw'
import plugin from '../../packages/plugin/README.md?raw'
import pluginExample from '../../packages/plugin/example/README.md?raw'
import schema from '../../packages/schema/README.md?raw'
import conceptMap from '../../packages/concept-map/README.md?raw'
import knowledgeGraph from '../../packages/knowledge-graph/README.md?raw'
import ui from '../../packages/ui/README.md?raw'

export const documentation: AiDocumentation = {
  nesso,
  guide,
  data,
  ai,
  plugin,
  'plugin-example': pluginExample,
  schema,
  'concept-map': conceptMap,
  'knowledge-graph': knowledgeGraph,
  ui,
}
