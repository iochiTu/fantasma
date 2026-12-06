# 3D panorama node guide

Put a panorama into a view you can rotate to look around the scene.

## Adding a panorama

After turning on the plugin, add a "3D panorama" node from the canvas create menu.

- Upload a panorama image.
- Connect an image node to the panorama node to use the upstream image.
- Open the generation panel, choose a configured image model and describe the scene to generate a panorama.

For uploads, use a 2:1 equirectangular panorama; ordinary photos load but may look stretched. AI generation always uses 2:1: choose a resolution and describe the scene, and the app adds what a panorama needs to the prompt.

## Viewing and editing

The node shows a preview by default and can be dragged directly. Double-click the node or click "Interact" in the toolbar to enter the panorama; drag to look around and scroll to change the field of view. Double-click again or click "Move" to leave. While interacting, a grab bar at the top of the node lets you select and drag it.

Check the prompt, model and settings before generating; generation uses the model you chose. Turning the plugin off keeps existing canvas content; turn it back on to keep viewing.
