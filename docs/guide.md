# Canvas controls and map actions

For a first look at Nesso, open **Settings → About → Introduction** and try the example. This page is for later, when you need a gesture or shortcut or want to know what an edit will change. **Cmd/Ctrl** means Command on macOS and Control on Windows or Linux. The shortcuts here are the defaults. To change one, open **Settings → Shortcuts**, click its keys and press the new combination, or press Escape to cancel. Combinations that another command or the notes editor already uses are refused. Each changed shortcut has its own reset button, and **Restore all defaults** resets them all. Copy, cut, paste, zoom, full screen, list indentation and line breaks in notes, and Cmd/Ctrl-click on links keep their keys.

**Cmd/Ctrl+1–9** switches canvas tabs. To change those shortcuts, choose **Switch to a canvas tab**, press only the new modifier keys, then release them. The digits stay the same.

## Explore the graph

Open **Graph** in the Explorer to see every concept at once, with larger bubbles for concepts that have more connections. Concepts that share a map gently pull toward one another, and a concept shared by several maps still appears as one bubble. Clicking a concept highlights its neighbors and shows its notes in the Inspector, and hovering over a concept or line shows the relation types. Double-click a concept to open the map that contains it. When several maps contain it you can choose one, and when none does you can create one.

With nothing selected, the Inspector filters the Graph. Click a map, a group, **Ungrouped**, or **No map** to toggle inclusion. Concepts outside the included rows are dimmed. Use the eye beside a row to hide or show it. A concept disappears when all of its maps are hidden, along with its relations; selected concepts stay visible. Use the eye beside **No map** to hide concepts that have no map.

Hover over a row that isn't hidden to preview its concepts by dimming the rest of the graph. Only included maps add colored outlines. When several included maps overlap, a concept's ring splits into segments and a relation into lanes. Concepts outside all maps have a dashed border. Hovering over a concept highlights its maps in the Inspector, their groups if collapsed, or **No map** if the concept belongs to none. Filtering and hovering leave the layout in place. The document keeps the filter and the groups you collapse in it.

Drag the background to pan, scroll or pinch to zoom, or press **F** to fit the graph. With a filter active, **F** fits the matching concepts; if none match, it fits every visible concept. You can drag a bubble to nudge the automatic layout, which settles once you let go, so arrange the concepts on a map when you want a layout to stay put. Graph remembers its pan and zoom while you switch between maps during a session. When you reopen Nesso, Graph fits the recalculated layout. Each map remembers its own pan and zoom across restarts.

## Work on a map

### Add or reuse a concept

- Double-click an empty spot, or right-click there and choose **Add concept**. When something is selected or you are naming a concept, the first click only clears the selection or saves the name, so double-click again to add a concept. You can also use the toolbar or **Cmd/Ctrl+Enter**, and if one concept is selected, the new one is linked to it with the vocabulary's default relation type.
- To build a chain, select a concept and drag its connection handle to empty space. Nesso creates a linked concept there and lets you name it right away, and a single undo removes the whole addition.
- While you name a new concept, Nesso suggests matching concepts from other maps. Choose one to reuse it, or press Enter without choosing to keep a new, independent concept. To add an existing concept later, search for it and choose **Add to map**.
- To rename a concept, double-click its label or select it and press **Enter**. Press Enter or click away to save, or Escape to cancel, and the new label shows up on every map that uses the concept.

### Connect and arrange

Drag a concept's connection handle to another concept, then select the relation to set its type in the Inspector. To reconnect several relations together, select ones that share a source or target and drag that endpoint. A duplicate or self-connection cancels the whole reconnection.

| To…                             | On the map canvas                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Select several items            | Shift-drag the background to box-select. Shift-, Ctrl-, or Cmd-click toggles an item. **Cmd/Ctrl+A** selects everything visible and **Escape** clears the selection. Drag a selected concept to move the selection.                                                                                                                                                         |
| Style labels                    | Select concepts and use **Cmd/Ctrl+B** (bold), **Cmd/Ctrl+I** (italic), or **Cmd/Ctrl+Shift+X** (strikethrough). Styles and colors apply only to this map.                                                                                                                                                                                                                  |
| Bend a relation                 | Select a single relation and drag its midpoint. Double-click the handle or choose **Reset curve** to straighten it back to its automatic path. Grouped, bundled, and self-relations cannot be bent.                                                                                                                                                                         |
| Group related concepts visually | **G** toggles **Group relations**. Nearby concepts sharing the same relation type and source or target can appear in a box. Click or drag its outline to select or move the concepts, or click the relation line to select the relations. When a selected relation joins a group, all of the group's relations become selected, so edits and deletion apply to all of them. |
| Find commands or frame the map  | Right-click a concept, relation, selection, or the background for actions at that spot. **F** fits the view. The canvas lock disables editing gestures, but you can still navigate, copy, and undo.                                                                                                                                                                         |

Relations sharing a type and source or target can also share one labeled segment that branches to each concept or group, even when the concepts are scattered. **G** toggles these bundles too. Click the segment to select every relation in the bundle, or a branch to select its relation, or every relation of its group. Each side of a concept has at most one labeled bundle; relations of other labeled types there stay separate.

To connect a concept to every member of a relation group, drop its connection handle on the group's outline. To connect in the other direction, click the outline to select the group, then drag the handle at its top-right corner to a concept. Dropping that handle on empty space creates a concept linked from every member and opens its label for editing. Each gesture is one undo step. A duplicate or self-connection cancels the whole gesture, and you can't connect two groups directly.

### Copy, delete, and undo

**Cmd/Ctrl+C**, **X**, and **V** copy, cut, and paste the selection, except in a text field, where they edit text as usual. Pasted concepts join the active map with their labels, relations, and layout. If you paste what you just cut, concepts that still exist elsewhere in the graph are reused instead of duplicated.

**Delete** or **Backspace** removes the selection. What it removes depends on where you are:

- **On a map**, a concept that also belongs to another map is only removed from this one, while a concept that appears nowhere else is deleted from the graph. If you select every concept on the map and press Delete, Nesso asks whether to delete the map.
- **In Graph**, deletion affects the graph itself, so Nesso asks for confirmation when a selected concept belongs to a map. Deleting a relation removes that connection everywhere it appears.

Cut follows the same rules, except that you can't cut every concept in the graph. **Undo** and **Redo** in the toolbar step through graph and map edits, including cut and paste, while a plugin's private data, such as a review rating, has its own controls.

## Notes

With nothing selected on a map, the Inspector shows the map's **Notes** below its name. They're the place to write about the map as a whole, while text that should follow a concept across maps belongs in that concept's notes, shown when you select it. On a phone, **Details** in the map header's menu shows the map notes read-only, next to **Review** and other plugin panels.

Both note fields support Markdown formatting and task lists, whose checkboxes you can tick right in the Inspector. While a note is focused, **Cmd/Ctrl+F** or the search button opens **Find in note**, where Enter and Shift+Enter step through matches and Escape takes you back to editing. Undo in the editor only affects the note while it's focused, and afterwards the toolbar's **Undo** reverts note edits together with other graph and map edits.

Map notes are included in JSON-LD exports and backups, and if you undo a map deletion, its notes come back with it. **Graph** has no notes. Graph notes written in earlier versions are no longer shown but stay in your local data and backups.

## Review

Open the **Review** tab on a map. In a round, try to recall each concept before revealing the answer. When the concept has connections in this map, the prompt shows their types and directions so you can try to recall what's at the other end, and the answer then shows the concept's notes and connections.

To manage Review or another plugin with a tab, right-click its tab. Choose **Details** to open its page in Settings or **Disable** to turn it off. To bring it back, right-click empty space in the tab bar and choose **Enable**, or use **Settings → Plugins**.

Press **Space** to reveal the answer, then **1–4** to rate it **Again**, **Hard**, **Good**, or **Easy**. On a touch screen you can also swipe the revealed card left for **Again** or right for **Good**. The rating schedules the concept's next review across all its maps. To revisit earlier ratings in the round, use **Undo rating** or **Backspace**, which also work from the completion screen. **Escape** or **End session** takes you back to the overview and keeps the ratings you've already given. On a phone, **Close** ends the session and also keeps your ratings. If progress can't be read or saved, reload it before rating again.

## Share a map or restore your work

| Goal                                                       | Use                                                                                                                                                                          |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Send someone an editable map                               | Choose **Export json** on the map for JSON-LD with concept and map notes, relations, layout, and styles. Exporting from **Graph** includes all concepts without map layouts. |
| Share a picture                                            | Choose **Export PNG**. It captures the whole canvas in the current theme, without selection highlights or controls.                                                          |
| Bring another map into your graph                          | **Import json** creates concepts with new IDs and recreates any maps in the file. Without maps, the concepts are added to the graph only. The import is one undo step.       |
| Recover map notes, review progress, and workspace together | Use **Settings → Data → Backup** on desktop. Restoring a backup also brings back preferences. It doesn't reinstall plugins. See [data, backups, and sync](data.md).          |
| Edit the same graph on several computers                   | Turn on **Settings → Data → Sync** on desktop with a folder that your cloud service shares. See [data, backups, and sync](data.md#sync).                                     |

## Connect an AI assistant

In the desktop app, open **Settings → AI → MCP server**:

- For **Claude Desktop**, choose **Connect** and approve the extension in Claude Desktop.
- For **ChatGPT Desktop** or **Codex**, choose **Connect** next to **ChatGPT and Codex** and approve the configuration change in Nesso.
- For **LM Studio** 0.3.17 or later, choose **Connect**, confirm in LM Studio, and chat with a model that supports tools.
- For **OpenCode V2**, choose **Connect** next to **OpenCode** and approve the configuration change in Nesso. The global entry uses the local stdio command and applies to OpenCode’s terminal, desktop and web apps. If Nesso doesn't appear in OpenCode, run `/reload` there.
- For another assistant, choose **Start server**, then copy the command from **Other clients** and add it to that assistant's configuration as a local (stdio) MCP server. The command connects the assistant to the running server in Nesso.

Keep Nesso open while you use the assistant. Once connected, it can read your graph. Changes visible in the open map or graph can apply immediately; edits to other existing maps, pins, or map groups ask for approval. The **Undo** notification groups recent AI edits and undoes them together. Its 10-second timer restarts with each edit, and it closes if you dismiss it or make a document edit. You can still step through the changes with the toolbar's **Undo** after the notification closes.
