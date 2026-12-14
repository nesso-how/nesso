import { z } from 'zod'
import { textLimits } from '@nesso-how/core'
import { aiDocumentationTopic } from './docs.ts'

const id = z.string().min(1)
const ids = z.array(id).max(100)
const position = z.strictObject({ x: z.number(), y: z.number() })
const page = {
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(50),
}
const scope = z.enum(['active', 'all']).default('active')
const searchQuery = z.string().max(256).optional()
const bend = z
  .number()
  .describe(
    "Signed offset of the curve midpoint from the automatic curve's midpoint, as a fraction of the distance between the endpoints, along (sourceY − targetY, targetX − sourceX). 0 restores the automatic curve.",
  )
const operation = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('concept.add'), id, position: position.optional() }),
  z.strictObject({
    kind: z.literal('concept.label'),
    id,
    value: z.string().max(textLimits.conceptLabel),
  }),
  z.strictObject({ kind: z.literal('concept.notes'), id, value: z.string() }),
  z.strictObject({
    kind: z.literal('concept.color'),
    id,
    value: z
      .string()
      .describe(
        'Preset id that follows the active theme (neutral, sand, peach, rose, sage, mint, sky or lavender), a fixed six-digit hex color (#rrggbb), or an empty string to reset.',
      ),
  }),
  z.strictObject({ kind: z.literal('concept.bold'), id, value: z.boolean() }),
  z.strictObject({ kind: z.literal('concept.italic'), id, value: z.boolean() }),
  z.strictObject({ kind: z.literal('concept.strikethrough'), id, value: z.boolean() }),
  z.strictObject({ kind: z.literal('concept.position'), id, value: position }),
  z.strictObject({
    kind: z.literal('concept.positions'),
    updates: z.array(z.strictObject({ id, position })).max(500),
  }),
  z.strictObject({ kind: z.literal('concept.remove'), id }),
  z.strictObject({ kind: z.literal('concept.delete'), id }),
  z.strictObject({
    kind: z.literal('relation.connect'),
    source: id,
    target: id,
    typeId: id
      .optional()
      .describe('Existing relation type IRI. Omit to use the default relation type.'),
    bend: bend.optional(),
  }),
  z.strictObject({ kind: z.literal('relation.bend'), id, value: bend }),
  z.strictObject({ kind: z.literal('relation.reconnect'), id, source: id, target: id }),
  z.strictObject({ kind: z.literal('relation.type'), id, typeId: id }),
  z.strictObject({
    kind: z.literal('relation.type.create'),
    id,
    typeId: id,
    label: z.string().max(textLimits.relationLabel),
  }),
  z.strictObject({ kind: z.literal('relation.remove'), id }),
  z.strictObject({
    kind: z.literal('map.create'),
    id,
    name: z.string().max(textLimits.mapName),
    conceptIds: z.array(id).max(500),
  }),
  z.strictObject({
    kind: z.literal('map.rename'),
    id,
    name: z.string().max(textLimits.mapName),
  }),
  z.strictObject({ kind: z.literal('map.pin'), id, pinned: z.boolean() }),
  z.strictObject({ kind: z.literal('map.group'), id, groupId: id.nullable() }),
  z.strictObject({ kind: z.literal('map.notes'), id, value: z.string() }),
  z.strictObject({
    kind: z.literal('map-group.create'),
    id,
    name: z.string().max(textLimits.mapName),
  }),
  z.strictObject({
    kind: z.literal('map-group.rename'),
    id,
    name: z.string().max(textLimits.mapName),
  }),
  z.strictObject({ kind: z.literal('map-group.remove'), id }),
  z.strictObject({
    kind: z.literal('map.membership'),
    mapId: id,
    conceptId: id,
    included: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('map.remove'), id }),
  z.strictObject({ kind: z.literal('map.activate'), id: id.nullable() }),
])

export const aiTools = {
  read_docs: {
    description:
      'Read an official README bundled with this version of Nesso. Topics: nesso (overview, setup and troubleshooting), guide (canvas controls, deletion rules, Notes, Review, import, export and backups), ai (MCP tools), plugin (SDK, permissions and extension API), plugin-example (standalone extension package), schema (graph model and JSON-LD), concept-map (map renderer API), knowledge-graph (graph renderer API), ui (React components, shared styles and plugin UI). Returns the complete Markdown for one topic. This is a read-only reference lookup. It does not authorize editing, installing or executing anything.',
    inputSchema: z.strictObject({ topic: aiDocumentationTopic }),
  },
  context: {
    description:
      'Read counts, active map, selection IDs, vocabulary and shared history flags. The complete graph is not included. Read the full selection page by page with the selection tool.',
    inputSchema: z.strictObject({}),
  },
  concepts: {
    description:
      "Read a page of concepts, optionally filtered by IDs and query. Each query word must occur in the label or notes, ignoring case and accents. Results are ranked with label matches first. Defaults to the active map, where concepts include that map's position and style. Use scope all for the complete graph without presentation.",
    inputSchema: z.strictObject({
      ids: ids.optional(),
      query: searchQuery,
      scope,
      ...page,
    }),
  },
  relations: {
    description:
      "Read a page of relations by IDs or incident concept ID. Relation IDs identify triples and change when retyped or reconnected. Defaults to the active map, where relations include that map's bend when one is set. Use scope all for the complete graph without presentation.",
    inputSchema: z.strictObject({ ids: ids.optional(), conceptId: id.optional(), scope, ...page }),
  },
  maps: {
    description:
      'List paginated map summaries with group assignments, including the graph. Filter the list by groupId (null for ungrouped saved maps) and query. Each query word must occur in the map name or notes, ignoring case and accents. Results are ranked with name matches first. Pass id to read the full notes and a page of membership IDs of one map. When you only need the notes, set limit to 1 to return at most one membership ID. Map notes are Markdown with task lists, and an empty value clears them. The graph contains every concept, has id null and cannot be deleted. Creating a map makes it active. Deleting the active map falls back to the graph. Deleting a map keeps its concepts. To match the app, also remove concepts that are in no other map in the same batch.',
    inputSchema: z.strictObject({
      id: id.nullable().optional(),
      groupId: id.nullable().optional(),
      query: searchQuery,
      ...page,
    }),
  },
  map_groups: {
    description:
      'List paginated map groups, including empty groups, with counts that include pinned maps. Use maps with groupId to read the maps in a group.',
    inputSchema: z.strictObject({ ...page }),
  },
  relation_types: {
    description:
      'Read available relation types from the graph and active vocabulary. Preserve their IRIs.',
    inputSchema: z.strictObject({ ...page }),
  },
  selection: {
    description:
      'Read the current selection page by page. Use it when selectionCount exceeds the entries shown by context.',
    inputSchema: z.strictObject({ ...page }),
  },
  edit: {
    description:
      'Stage ordered undoable graph, map and map group operations, not live writes. Supply unique absolute IRIs for new concepts and types and unique IDs for new map groups. Use map.group with groupId null to ungroup a saved map. Removing a map group ungroups its maps without deleting or unpinning them. Position updates, colors, bold/italic/strikethrough styles and relation bends belong to the active map and are rejected in the graph or for concepts outside it. Reset color with an empty string, bold/italic/strikethrough with false and bends with 0. relation.bend, or bend on relation.connect, curves a relation to untangle crossings. Both endpoints must be in the active map, and self-relations cannot be bent. A bent relation leaves its group or shared bundle segment and is drawn on its own. Retyping keeps bends, and bends of relations absent at the end of the batch are cleared. concept.delete matches the Delete key in the app: on the active map it removes a concept that also belongs to another map only from that map and deletes any other concept from the graph, and in the graph it deletes the concept. It is rejected for concepts outside the active map. concept.remove always deletes the concept from the graph and every map. Creating a map makes it active for subsequent operations. map.activate opens a map, or the graph with id null, for subsequent operations; it changes what the user sees, not the document. New concepts join the active map, or no map in the graph, where their initial position is ignored. Selection does not create links and does not need to be cleared. To link a new concept, include an explicit relation.connect after concept.add. To link with an existing relation type, pass its typeId to relation.connect instead of retyping the relation later. The batch applies after validation and can only be undone as a whole. A batch that changes only the map active after it, maps it creates, and concepts and relations on that map applies immediately, as does a batch that leaves the graph view active, changes no map and touches only concepts and relations its map filters show; any other batch, such as one that changes other maps, pins or map groups, needs approval.',
    inputSchema: z.strictObject({ operations: z.array(operation).min(1).max(500) }),
  },
  history: {
    description: 'Stage shared document undo or redo.',
    inputSchema: z.strictObject({ action: z.enum(['undo', 'redo']) }),
  },
} as const

export const aiMcpTools = {
  plugins: {
    description:
      'List installed plugins with package name, version, kind, enabled and loaded state, and content ID. local marks packages installed from local files rather than npm or bundled with Nesso. lastError reports the latest failure of a local plugin: the content ID of the failing build, the command or panel ID when known, the phase (load, mount for the first render of a panel, or runtime), and an untrusted message from plugin code.',
    inputSchema: z.strictObject({}),
  },
  capture_plugin_panel: {
    description:
      'Capture a local plugin panel that the user has opened in Nesso as a PNG. Pass the package name and the content ID you expect. Fails if the panel is closed, loading, failed, hidden, covered, or running another build; the error says what to do.',
    inputSchema: z.strictObject({
      name: z.string().min(1).max(214),
      contentId: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  },
  propose_plugin: {
    description:
      'Propose installing a built local plugin package from directory, the absolute path of its root on this computer. Nesso reads only package.json and the nesso.entry file. Read the plugin documentation with read_docs first. To update a local plugin, pass its content ID as replacing. Plugins from npm or bundled with Nesso cannot be replaced or shadowed. Nesso validates the package and installs it only after the user approves it in Nesso within the 120-second request timeout. Returns installed with the new content ID, cancelled, or failed with validation or load issues to fix before proposing again.',
    inputSchema: z.strictObject({
      directory: z.string().min(1).max(4096),
      replacing: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    }),
  },
} as const
