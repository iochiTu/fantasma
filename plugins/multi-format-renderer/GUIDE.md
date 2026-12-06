# Multi-format renderer guide

Edit web snippets, formatted text and vector graphics on the same canvas.

## Adding content

After turning on the plugin, add a "Content renderer" node from the canvas create menu. Select it and click "Edit" in the toolbar, choose HTML, Markdown or SVG at the top, type the content, then click "Preview" to see the result.

- **HTML**: shows a web snippet; use the node toolbar to switch between editing, preview and interaction.
- **Markdown**: write headings, lists, code and links and see the formatted result.
- **SVG**: write or paste vector graphics and see a preview.

## Generating with AI

Click the node to open a prompt box below it. Type what you want and press Enter or click send: the default text model generates content in the current format and shows it right away. If the node already has content, it's revised instead; text from connected upstream nodes is used as reference. Choose a text model in the channel settings before generating.

## Using upstream text

Connect a text node to a node in HTML format and use {{input}} in the HTML to insert the upstream text, which makes it easy to put generated text into a display template.

## Working with the node

Type in the editor to change content; use the area around the node and the toolbar to move or resize it. Turn on "Interact" before using controls inside an HTML preview.

Turning the plugin off doesn't delete existing canvas content; turn it back on to keep editing and previewing.
