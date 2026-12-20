# Data, backups, and sync

The desktop app keeps your graph on your computer, backs it up automatically, and can sync it with your other computers through a folder shared by a service such as Dropbox, iCloud Drive, OneDrive, or Syncthing. Nesso has no accounts and never hosts your graph. Everything on this page is under **Settings → Data**. The web demo keeps its data in your browser and has none of these settings.

## Data folder

**Data folder** shows where Nesso keeps your graph, maps, preferences, and plugin data, and **Open folder** shows it in your file manager. **Change** moves the data to an empty folder you choose. Editing pauses while Nesso copies and verifies the files, and if anything fails the original folder stays active. **Restore default** moves the data back to the app profile. The [data folder layout](architecture.md#from-memory-to-disk) describes the files it holds.

Don't edit a data folder kept in a cloud-synced folder from several computers. Each save rewrites whole files, so one computer can overwrite another's work, and conflicted copies are ignored. To work on several computers, keep each data folder local and turn on [sync](#sync).

## Backups

Nesso backs up your data every 15 minutes when something has changed, and before every restore, keeping the latest 10 copies. **Backup folder** shows where they go, and you can change it or restore the default. **Create backup** saves a copy wherever you choose outside Nesso's own folders.

A backup holds the document with its maps and workspace, your preferences, and private plugin data such as review progress. It leaves out installed plugins and other files in the data folder. **Restore backup** replaces your current data and reloads Nesso. It can't be undone, but the automatic backup taken just before it keeps the data it replaced. To bring concepts from another graph into yours without replacing it, export them as JSON-LD and use **Import json**, which creates them with new IDs.

## Sync

Sync lets several computers edit the same graph, offline too, and merges their changes through a shared folder. Each computer keeps its own data folder and writes only its own files in the shared folder, so the sync service never has to choose between conflicting files. Nesso syncs at startup, soon after the folder changes, and periodically while it's open. Edits made while the folder is unreachable are kept and merge once it's back.

Sync covers the graph, maps and their layouts, pinned maps, map groups, notes, and private plugin data. Preferences and each computer's view stay local: the open map, pan and zoom, collapsed map groups, and the graph filter.

### Turn on sync

**Set up sync** asks for a folder that your service shares with your other computers. It can't be the data folder, or contain it or sit inside it. Before turning sync on, Nesso reminds you that sync files are not encrypted: anyone who can open the folder, including its cloud provider, can read your graph. What happens next depends on the folder:

- **Empty:** your graph becomes the shared one.
- **Holding another graph:** choose **Keep the folder's graph** or **Keep this computer's graph**. Nesso backs up the other one on this computer.
- **Already syncing this graph:** this computer takes the folder's version, after backing up its own.

Once sync is on, the section shows the last sync, how many devices are registered, and how many notes have conflicts. **Manage sync** opens the details.

### How edits merge

When two computers change the same label, style, or position before they sync, the latest edit wins, and an edit made after seeing another always wins over it. Edits are ordered by each computer's clock, so keep clocks set automatically. Deleting a concept or map wins over a concurrent edit to it, and relations whose concepts are gone are dropped. Undo reverts only your own edits and never overwrites a later edit from another computer.

Notes are the exception. When the same note changes on two computers before they sync, the latest version becomes the note and the losing edit can stay as a recoverable copy. Typing counts as one edit until you leave the note, select something else, or stop for 5 seconds.

### Review note conflicts

If you edit your own draft again before receiving a conflicting edit that wins over it, the newer draft takes the place of the earlier one. If you receive the winning edit first and then edit the note, your earlier draft stays recoverable. Drafts from different computers are handled independently.

**Manage sync** lists the notes with copies. **Review copy** shows the current note next to a copy, each with the device and time of its edit; with several copies, choose which one to compare. Reviewing changes nothing on its own:

- **Copy to clipboard** copies the copy's Markdown.
- **Replace with copy** replaces the whole note with the copy on every computer. The text it replaces isn't kept as a copy.
- **Discard copy** removes the copy on every computer and leaves the note as it is.

**Back to conflicts** returns to the list.

### Devices

**Registered devices** lists the computers that have synced through the folder and their last activity, whether or not they are online. Each is named after the computer's network name. Remove the computers you no longer use: until then, the folder keeps old files they may still need. A removed computer that is still in use syncs again only after you reconnect it, and the edits it hadn't shared go to a backup on that computer. Nesso deletes a removed device's files once it has been inactive for 30 days and every other computer has its edits.

### Disconnect and reconnect

**Disconnect** pauses sync on this computer. It stays registered and keeps your edits, and **Reconnect** to the same folder merges the edits made meanwhile on every side. Connecting to a different folder instead removes this computer from the old one if Nesso can reach it; otherwise, remove it there from another computer.

While sync is on, restoring a backup replaces the graph on every registered computer. To restore it only on this computer, choose **Disconnect and restore**. When you reconnect, the restored graph goes to a backup and the shared graph comes back.

### When sync stops

The Sync section says when sync needs attention:

- **The folder is unavailable:** Nesso keeps your edits and retries. Check that the drive or cloud service is connected.
- **Another device uses a newer version of Nesso:** update Nesso on this computer. Until then, your edits stay here.
- **Another device removed this one:** **Reconnect** to sync again.
- **Nesso can't read or merge the sync data:** set up sync again, disconnecting first if needed.

When edits made on this computer can't reach the shared graph, for example after another device removed it, Nesso saves them in a `nesso-backup-<id>.json` file in the data folder and shows a notification with **Open folder**. Restoring that backup replaces the current graph, on every registered computer while sync is on.
