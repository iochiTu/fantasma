# 3D Director Desk

Turn on 3D Director Desk in "Settings → Plugins". Choose "3D Director Desk" from "Extension nodes and tools" in the canvas bottom bar, then click "Open Director Desk" in the new node.

1. Pick a character, prop or camera under "Scene objects" on the left and adjust its properties on the right. The central viewport switches between the director view and the camera view. On narrow screens, use "Scene" and "Properties" to open the side panels.
2. Select a camera or character and click "Draw path" under "Motion" on the right. Press and drag from the starting point in the viewport, then release to save. The top view suits floor movement; the front and side views can draw rising and falling. During preview or recording, characters turn along the path, step with alternating feet and come to rest at the end. "Travel time" defaults to how long you took to draw; make it longer to move slower, shorter to move faster. Press Esc while redrawing to cancel and keep the original path.
3. Click "Shoot" at the bottom of the viewport, or shoot from a chosen camera. The picture is added to the canvas and connected to the Director Desk node. "More tools" can shoot four-way or twelve-way turnarounds.
4. Click "Record" to play every path from zero seconds at once, then click "Stop recording". Without paths you can still move the view or change the scene by hand. A silent video of the current framing is added to the canvas as a video node. Closing the Director Desk while recording also ends the recording and saves the video.
5. Connect an image to the Director Desk node, then click "Use connected image" under "Panorama background" in the scene properties to use it as the background.
6. Closing it at the top right (or pressing Esc) saves the scene and returns to the canvas; open the same node again to keep editing. Each Director Desk node keeps its own scene.

Under "Camera layout" at the top, choose "Orbit a target", fill in the target object, distance, height relative to the target and number of shots, then click "Add shots" after generating the layout. The distance must be greater than zero and the number of shots a positive whole number; the height can be negative. Existing shots are kept, and a whole batch of new shots can be undone at once. Closing the layout panel or leaving the scene discards results you haven't applied.

The Director Desk tools for the built-in chat and external agents (reading camera targets, adding orbit shots) need the Director Desk to be open first; otherwise they ask you to open it.

The editor is adapted from [3D Director Desk](https://github.com/jiguang132/storyai-3d-director-desk) and uses procedural characters. See LICENSE in the package for the source license.
