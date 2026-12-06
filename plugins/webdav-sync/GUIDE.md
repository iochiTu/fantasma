# WebDAV sync

Open the WebDAV sync settings in "Settings → Plugins" and fill in the server address, remote folder, username and app password. You can save the settings and test the connection before turning the plugin on; once it's on, click "Sync now". By default WebDAV uses an `infinite-canvas` folder under the server's root address.

Sync covers canvases, canvas chats, standalone works, My assets, and image, video and audio generation history. When a sync finishes you can see each item's name and count.

Copies of the same item are merged by when they were last saved. Deleting canvases and plugin records also syncs. Standalone works keep their ID, owning plugin and attachments; the receiving device can sync first and open them after turning on the matching plugin. To receive a newer version of a work you're editing, save it and close the editor first. If an older work reports a missing save time, open it, make an edit and save, then sync again. Original files referenced by canvases, standalone works and plugin records travel with them. Model keys, connection passwords, private plugin settings and running model tasks stay on this device. In web mode, the browser's network settings apply; the local workbench connects through the workspace.

Canvases sync first, then the conversations that belong to them. Reference images in messages and the images needed to continue a chat are saved with them, and deleted conversations sync too. If a reply is in progress, wait for it to finish; if a newer version arrives for a conversation you're drafting, deal with the draft first and try again. The currently selected conversation stays on this device.

Keep the settings open while syncing. Closing the settings or turning the plugin off cancels the sync, and anything already transferred is kept. Connection settings are saved per plugin and per transfer method, and can be used again after turning the plugin back on.

If a sync says original files are missing or damaged, restore the original from a backup, or choose the complete file again in the work, save, and try again. If the remote folder uses the older sync format, keep that folder, enter a new empty one, and sync first from the device that has the complete works. If there's a conflict, wait until both sides have saved their edits and try again; if the same file already differs on the two sides, keep both originals, re-import the file on one side so the work points to the new file, then sync again.

If you turn the plugin off, replace it or turn it back on during a sync, sync again.

When two devices change the same remote manifest at once, WebDAV servers that support version checks accept only writes that still match the original version. If a sync reports that the remote copy changed, save your current edits and sync again. Each item is saved separately: if a sync fails partway, the finished parts are kept, and "Last synced" updates only when the whole sync succeeds.

The connection test checks the address, account and folder. A failure message ends with the reason the server gave, such as `HTTP 507` (not enough space) or the original network error. Sync stops if the server address redirects; enter the full address it redirects to. If a sync says it can't check the remote version, ask the server's administrator to confirm support for strong ETags and conditional writes. Direct cross-origin connections from a browser also need the server to allow the `If-Match` and `If-None-Match` request headers and expose the `ETag` response header. If the server ignores conditional writes, devices may still overwrite each other; use a server that supports them.
