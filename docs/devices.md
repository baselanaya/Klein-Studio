# Device models

Klein draws phones, tablets and laptops itself (procedural models in `packages/render/src/stage/devices.ts`). Those
are always there and are what the repository ships. A bought model can replace one (decision 8). Klein never
downloads one and the repository never holds one: bought models live in `assets/devices/`, which git ignores.

## Dropping one in

1. Put the model file in `assets/devices/` (or in the folder `KLEIN_DEVICES_DIR` names), as `.glb`, or as
   `.gltf` with its `.bin` and textures beside it.
2. Write `assets/devices/manifest.json`:

   ```json
   {
     "devices": {
       "studio-phone": {
         "file": "studio-phone.glb",
         "screen": "Screen",
         "uv": [0, 0, 1, 1],
         "aspect": 0.4615,
         "scale": 100,
         "rotation": [0, 0, 0],
         "licence": "assets/devices/LICENCE-studio-phone.txt"
       }
     }
   }
   ```

3. Name it on a device: `{ "op": "set", "id": "<device>", "props": { "asset": "studio-phone" } }`. A device
   without `asset`, or whose asset cannot be loaded, is drawn procedurally; the editor's console says why.

The daemon serves the folder to the editor at `/devices/`, behind the same session cookie and Origin checks as
everything else it serves. Only plain files directly in the folder are served, by name; links are not followed.
The editor reads the manifest when it first shows a stage; reload the tab after changing it.

## What a model must provide

- **A screen mesh, by name.** One mesh whose name is the manifest's `screen`. Klein replaces its material with the
  frame's pixels (unlit, so the design's colours come out as designed). Its geometry should be the lit area only,
  flat or nearly so, without the bezel.
- **Screen UVs.** The screen mesh's UVs map the lit area into texture space, with v running downwards (the glTF
  convention: v = 0 is the top of the image). If they cover only part of 0..1, give that part as `uv`
  (`[u0, v0, u1, v1]`). The frame fills the rectangle edge to edge, cropped to keep its own proportions.
- **Aspect.** `aspect` is the lit screen's width over its height (portrait phone: about 0.46).
- **Scale and orientation.** `scale` is centimetres per model unit: 100 for a model in metres (the glTF default),
  1 for one in centimetres. After `rotation` (degrees about x, then y, then z) the screen must face +z with its
  top towards +y. Klein moves the model so the screen's centre is the device's origin, as with its own devices.
- **Materials.** PBR metallic-roughness, as glTF has it. Klein lights the stage with an environment map and three
  lights; emissive or baked lighting fights them.
- **Size.** Real-time: a few hundred thousand triangles at most, textures at most 2048 px. Draco and meshopt
  compression are not decoded.
- **Licence.** Terms that allow real-time rendering inside a distributed web application, including showing
  the model in stills and videos that leave the machine. Many marketplace licences allow renders but forbid
  redistributing the model "in an application"; the editor's server sends the file to the browser, which counts.
  `licence` must say where the terms are written down; Klein checks only that it is there.

## Tested

`e2e/stage-render.spec.ts` ("a glTF device") writes a model of its own (a plate and a `Screen` quad, as
`.gltf` with its `.bin`), points `KLEIN_DEVICES_DIR` at it, and checks that a still shows the plate and that the
screen shows the page as a block animates it.

## Checks

`checkManifest` (`packages/render/src/stage/gltf.ts`) refuses a manifest whose ids are not slugs (a-z, 0-9, -),
whose files are not plain `.glb`/`.gltf` names, whose `uv` runs backwards, or that names no licence. A model with
no mesh of the screen's name is refused when it loads.
