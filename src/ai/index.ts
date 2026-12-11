import type { AiPlugins } from './plugins.ts'
import { describePlugins, locatePluginPanel, proposeLocalPlugin } from '../plugins/index.ts'
import { documentation } from './docs.ts'

export { documentation }
export const aiPlugins: AiPlugins = {
  list: describePlugins,
  propose: proposeLocalPlugin,
  locate: locatePluginPanel,
}
