# Launch video transcript

An agent (Claude Opus 5.5) made `tidewell-launch.mp4` from benchmark brief 6, run 2 of the M16 benchmark, using only the Klein Studio MCP tools. Tool inputs and results are shortened; images the tools returned are left out. The brief:

> landing.klein in this folder is the product page of a fictional app, "Tidewell", made earlier by someone else, and music.wav is a 20 second music track for its launch. Make a 15 second launch video for Tidewell in landing.klein:
> 1. Show the real product page (the "Tidewell Landing" frame itself, not a copy) on a 3D laptop, the camera moving and the page scrolling on its screen so the hero, the features and the pricing are each seen.
> 2. Animate parts of the page on the device in time with that: the hero headline and buttons, then the three pricing cards (staggered).
> 3. End on a title card with the app's name and a call to action.
> 4. Import music.wav and use it as the soundtrack, faded out at the end.
> 5. Check it with filmstrips and stills, then export it to MP4 at 1080p 30 fps with its sound (klein_export, format mp4) and wait for the job to finish.
> 
> Work only through the Klein Studio MCP tools (no shell or file tools exist). Keep all content fictional: no real people, brands or companies. Check your work by rendering stills and looking at them, and fix what looks wrong; aim for a result a professional designer would accept. Save final stills into the export directory with save_as. When finished, end your last message with two sections: OUTPUT (files and node ids you made) and FRICTION (every refused call and its error, every confusing error message, every tool or capability you wished existed, every workaround you invented, anything you gave up on or could not do, and what in the result you are still unhappy with). Be specific and honest.

1. `klein_get_outline` `{"doc": "landing.klein", "depth": 3}`
2. `klein_get_schema` `{"topic": ["motion", "camera", "devices", "export", "ops"]}`
   - result: {"rev":0,"nodes":[{"id":"doc","name":"Tidewell Landing","kind":"document","parent":null,"children":23},{"id":"p1","name":"Page 1","kind":"page","parent":"doc","children":6},{"id":"n_bxy26l","name":"Button","kind":"frame","parent":"p1","children":1,"box":[1600,0,150.47,49]},{"id":"n_y4hhqz","name":"Label","kind":"text","parent":"n_bxy26l","children":0,"box":[24,14,102.47,21],"text":"Start free tria … (4563 more characters)
   - result: {"kinds":[],"defs":{},"notes":[],"text":"# Motion\n- A scene is a child of the document with w, h, duration (seconds), fps and background. It holds layers, as a page does, and blocks.\n- A block animates one property of one layer of its scene: { target, prop, from?, to, t0, t1, ease }, times in seconds. target may be a layer inside an instance there (instance/…/layer, as set takes it), or a layer  … (13955 more characters)
3. `klein_get_outline` `{"doc": "landing.klein", "root": "n_kafkhj", "depth": 4, "limit": 200}`
   - result: {"rev":0,"nodes":[{"id":"n_kafkhj","name":"Tidewell Landing","kind":"frame","parent":"p1","children":6,"box":[0,0,1440,3206]},{"id":"n_j2x2lv","name":"Nav","kind":"frame","parent":"n_kafkhj","children":3,"box":[0,0,1440,88]},{"id":"n_s6m5bm","name":"Logo","kind":"frame","parent":"n_j2x2lv","children":2,"box":[120,28,121.43,32]},{"id":"n_bh2bwt","name":"Mark","kind":"frame","parent":"n_s6m5bm","chi … (8435 more characters)
4. `klein_get_schema` `{"kinds": ["scene", "stage", "camera", "device", "audio", "block", "text", "frame"]}`
   - result: {"kinds":[{"kind":"scene","props":{"w":{"type":"number","exclusiveMinimum":0},"h":{"type":"number","exclusiveMinimum":0},"duration":{"type":"number","exclusiveMinimum":0,"maximum":3600},"fps":{"type":"integer","minimum":1,"maximum":240},"background":{"$ref":"#/$defs/__schema0"},"reducedMotion":{"$ref":"#/$defs/__schema1"}},"defaults":{"w":1920,"h":1080,"duration":5,"fps":60,"background":"#FFFFFF"} … (16194 more characters)
5. `klein_render_image` `{"doc": "landing.klein", "target": "n_kafkhj"}`
   - result: {"width":460,"height":1024,"rev":0} [1 image]
6. `klein_import_asset` `{"doc": "landing.klein", "path": "music.wav"}`
   - result: {"hash":"ba30b92402e95d913493822b62d3e41e0ecefc8f02789192e63544e35f5e0c3a","kind":"audio","width":0,"height":0,"seconds":20}
7. `klein_apply` `{"doc": "landing.klein", "label": "Create Tidewell launch video scene", "ops": [{"op": "create", "ref": "$scene", "kind": "scene", "name": "Tidewell Launch", "at": {"parent": "doc"}, "props": {"w": 1920, "h": 1080, "duration": 15, "fps": 30, "background": "#F4EFE6"}}, {"op": "create", "ref": "$stage", "kind": "stage", "name": "Stage", "at": {"parent": "$scene"}, "props": {"environment": "soft", "shadow": 0.4, "bloom": 0.15}}, {"op": "create", "ref": "$cam", "kind": "camera", "name": "Camera", "at": {"parent": "$stage"}}, {"op": "create", "ref": "$laptop", "kind": "device", "name": "Laptop", "a … (365 more characters)`
   - result: {"rev":1,"applied":true,"refs":{"$scene":"n_tr6bzn","$stage":"n_hdf3jb","$cam":"n_weuzvn","$laptop":"n_xhculg","$audio":"n_o37hqb"},"summary":{"created":5,"updated":0,"moved":0,"deleted":0},"changes":[{"id":"n_tr6bzn","name":"Tidewell Launch","change":"created"},{"id":"n_hdf3jb","name":"Stage","change":"created"},{"id":"n_weuzvn","name":"Camera","change":"created"},{"id":"n_xhculg","name":"Laptop" … (117 more characters)
8. `klein_render_image` `{"doc": "landing.klein", "target": "n_tr6bzn", "suggest_camera": 0.75, "max_px": 800}`
   - result: {"width":800,"height":450,"rev":1,"cameras":{"front":{"position":[0,-7.98,80.7],"lookAt":[0,-7.98,11.04],"fov":30},"hero-left":{"position":[-34.07,6.5,70.05],"lookAt":[0,-7.98,11.04],"fov":30},"hero-right":{"position":[34.07,6.5,70.05],"lookAt":[0,-7.98,11.04],"fov":30},"top-down":{"position":[0,61.42,17.11],"lookAt":[0,-7.98,11.04],"fov":30},"close-up":{"position":[-6.55,0.93,41.84],"lookAt":[0,- … (23 more characters) [1 image]

**Agent:** Scene, laptop and soundtrack are in place. Next I'm adding the camera move, page scroll, entrance animations and the title card.

9. `klein_apply` `{"doc": "landing.klein", "label": "Camera, scroll and page animations", "ops": [{"op": "set", "id": "n_weuzvn", "props": {"position": [-30, 5, 74], "lookAt": [0, -7.98, 11.04], "fov": 30}}, {"op": "create", "kind": "block", "name": "Cam push-in", "at": {"parent": "n_tr6bzn"}, "props": {"target": "n_weuzvn", "prop": "position", "from": [-30, 5, 74], "to": [-6, -3, 62], "t0": 0, "t1": 4.6, "ease": {"cubic": [0.33, 0, 0.2, 1]}, "orbit": {"around": [0, -7.98, 11.04]}}}, {"op": "create", "kind": "block", "name": "Cam drift right", "at": {"parent": "n_tr6bzn"}, "props": {"target": "n_weuzvn", "prop" … (1869 more characters)`
   - result: {"rev":2,"applied":true,"refs":{},"summary":{"created":15,"updated":1,"moved":0,"deleted":0},"changes":[{"id":"n_weuzvn","name":"Camera","change":"set","props":["position","lookAt","fov"]},{"id":"n_ain34a","name":"Cam push-in","change":"created"},{"id":"n_qaahp6","name":"Cam drift right","change":"created"},{"id":"n_bwyufb","name":"Cam settle","change":"created"},{"id":"n_u24syk","name":"Scroll to … (681 more characters)
10. `klein_render_image` `{"doc": "landing.klein", "target": "n_tr6bzn", "frames": [0.1, 0.8, 1.6, 3, 5, 6.5, 8.3, 8.8, 9.2, 10, 11.5, 12.6], "max_px": 2048}`
   - result: {"width":2048,"height":951,"rev":2,"times":[0.1,0.8,1.6,3,5,6.5,8.3,8.8,9.2,10,11.5,12.6],"duration":15,"fps":30} [1 image]
11. `klein_apply` `{"doc": "landing.klein", "label": "Reframe camera, fix scroll stops", "ops": [{"op": "set", "id": "n_hdf3jb", "props": {"environment": "studio"}}, {"op": "set", "id": "n_xhculg", "props": {"finish": "graphite"}}, {"op": "set", "id": "n_weuzvn", "props": {"position": [-30, 8, 70], "lookAt": [0, -2.5, 11]}}, {"op": "set", "id": "n_ain34a", "props": {"from": [-30, 8, 70], "to": [-7, 1, 58], "orbit": null, "through": [[-18, 5, 64]]}}, {"op": "set", "id": "n_qaahp6", "props": {"from": [-7, 1, 58], "to": [15, 2, 58], "orbit": null, "through": [[4, 1.5, 56]]}}, {"op": "set", "id": "n_bwyufb", "props" … (211 more characters)`
   - result: {"rev":3,"applied":true,"refs":{},"summary":{"created":0,"updated":8,"moved":0,"deleted":0},"changes":[{"id":"n_hdf3jb","name":"Stage","change":"set","props":["environment"]},{"id":"n_xhculg","name":"Laptop","change":"set","props":["finish"]},{"id":"n_weuzvn","name":"Camera","change":"set","props":["position","lookAt"]},{"id":"n_ain34a","name":"Cam push-in","change":"set","props":["from","to","orb … (404 more characters)
12. `klein_render_image` `{"doc": "landing.klein", "target": "n_tr6bzn", "frames": [0.1, 1.6, 3, 4.6, 6.5, 8.6, 9.2, 10.2, 12.6], "columns": 3, "max_px": 1800}`
   - result: {"width":1800,"height":1098,"rev":3,"times":[0.1,1.6,3,4.6,6.5,8.6,9.2,10.2,12.6],"duration":15,"fps":30} [1 image]
13. `klein_apply` `{"doc": "landing.klein", "label": "Pull camera back", "ops": [{"op": "set", "id": "n_weuzvn", "props": {"position": [-34, 9, 76], "lookAt": [0, -2, 11]}}, {"op": "set", "id": "n_ain34a", "props": {"from": [-34, 9, 76], "to": [-8, 2, 68], "through": [[-22, 6, 73]]}}, {"op": "set", "id": "n_qaahp6", "props": {"from": [-8, 2, 68], "to": [16, 3, 67], "through": [[4, 2, 66]]}}, {"op": "set", "id": "n_bwyufb", "props": {"from": [16, 3, 67], "to": [0, 0, 70], "through": [[8, 1.5, 68]]}}]}`
   - result: {"rev":4,"applied":true,"refs":{},"summary":{"created":0,"updated":4,"moved":0,"deleted":0},"changes":[{"id":"n_weuzvn","name":"Camera","change":"set","props":["position","lookAt"]},{"id":"n_ain34a","name":"Cam push-in","change":"set","props":["from","to","through"]},{"id":"n_qaahp6","name":"Cam drift right","change":"set","props":["from","to","through"]},{"id":"n_bwyufb","name":"Cam settle","chan … (82 more characters)
14. `klein_render_image` `{"doc": "landing.klein", "target": "n_tr6bzn", "frames": [0.1, 3, 6.5, 9.5, 10.2, 12.6], "columns": 3, "max_px": 1800}`
   - result: {"width":1800,"height":736,"rev":4,"times":[0.1,3,6.5,9.5,10.2,12.6],"duration":15,"fps":30} [1 image]

**Agent:** Camera framing now works. Next I'm building the closing title card on brand colors.

15. `klein_get_nodes` `{"doc": "landing.klein", "ids": ["n_5ouagy", "n_2eipno", "n_rk7z6g", "n_iur7bw", "n_v4mg25", "n_33uyha", "n_4vryag", "n_bh2bwt", "n_wilxt2", "n_64qbwl", "n_emlnbf"]}`
   - result: {"rev":4,"nodes":[{"id":"n_5ouagy","name":"ink","kind":"variable","parent":"doc","props":{"value":"#0F2A33"}},{"id":"n_2eipno","name":"sea","kind":"variable","parent":"doc","props":{"value":"#1F6F6B"}},{"id":"n_rk7z6g","name":"sea_dark","kind":"variable","parent":"doc","props":{"value":"#14504D"}},{"id":"n_iur7bw","name":"foam","kind":"variable","parent":"doc","props":{"value":"#E3F0EC"}},{"id":"n … (1215 more characters)
16. `klein_get_nodes` `{"doc": "landing.klein", "ids": ["n_3abkbj"], "props": ["font", "size", "weight", "letterSpacing", "lineHeight"]}`
   - result: {"rev":4,"nodes":[{"id":"n_3abkbj","name":"Headline","kind":"text","parent":"n_kyn222","props":{"lineHeight":1.05,"size":64,"weight":700},"box":[0,60,536,201]}],"missing":[],"truncated":false}
17. `klein_apply` `{"doc": "landing.klein", "label": "Add end title card", "ops": [{"op": "create", "ref": "$card", "kind": "frame", "name": "Title Card", "at": {"parent": "n_tr6bzn"}, "props": {"x": 0, "y": 0, "w": 1920, "h": 1080, "layout": "column", "mainAlign": "center", "crossAlign": "center", "gap": 0, "opacity": 0, "fills": [{"kind": "radial", "center": [0.5, 0.42], "radius": 0.9, "stops": [{"at": 0, "color": "#1F6F6B"}, {"at": 1, "color": "#0F2A33"}]}]}}, {"op": "create", "ref": "$brand", "kind": "frame", "name": "Brand", "at": {"parent": "$card"}, "props": {"layout": "row", "w": "hug", "h": "hug", "gap" … (2172 more characters)`
   - result: {"rev":5,"applied":true,"refs":{"$card":"n_ym5jj5","$brand":"n_6xr5gy","$mark":"n_ixve3g","$word":"n_vkf2mg","$tag":"n_hxm32e","$ctaw":"n_7ud2kp","$cta":"n_teders","$note":"n_32a36d"},"summary":{"created":11,"updated":0,"moved":0,"deleted":0},"changes":[{"id":"n_ym5jj5","name":"Title Card","change":"created","props":["padding"]},{"id":"n_6xr5gy","name":"Brand","change":"created"},{"id":"n_ixve3g", … (505 more characters)
18. `klein_apply` `{"doc": "landing.klein", "label": "Animate title card", "ops": [{"op": "set", "id": "n_ym5jj5", "props": {"gap": 40}}, {"op": "set", "id": "n_7ud2kp", "props": {"padding": [36, 0, 0, 0]}}, {"op": "create", "kind": "block", "name": "Title card fade", "at": {"parent": "n_tr6bzn"}, "props": {"target": "n_ym5jj5", "prop": "opacity", "from": 0, "to": 1, "t0": 12.2, "t1": 12.9, "ease": {"cubic": [0.4, 0, 0.2, 1]}}}, {"op": "stagger", "targets": ["n_6xr5gy", "n_hxm32e", "n_7ud2kp"], "start": 12.6, "step": 0.2, "length": 0.8}]}`
   - result: {"rev":6,"applied":true,"refs":{},"summary":{"created":7,"updated":2,"moved":0,"deleted":0},"changes":[{"id":"n_ym5jj5","name":"Title Card","change":"set","props":["gap"]},{"id":"n_7ud2kp","name":"CTA Group","change":"set","props":["padding"]},{"id":"n_qr6o5c","name":"Title card fade","change":"created"},{"id":"n_cjwn2w","name":"Fade in","change":"created"},{"id":"n_vl6wmb","name":"Rise","change": … (260 more characters)
19. `klein_render_image` `{"doc": "landing.klein", "target": "n_tr6bzn", "frames": [12, 12.5, 12.8, 13.1, 13.5, 14.9], "columns": 3, "max_px": 1800}`
   - result: {"width":1800,"height":736,"rev":6,"times":[12,12.5,12.8,13.1,13.5,14.9],"duration":15,"fps":30} [1 image]
20. `klein_get_nodes` `{"doc": "landing.klein", "ids": ["n_vl6wmb", "n_ay2g26", "n_j7iji5"]}`
   - result: {"rev":6,"nodes":[{"id":"n_vl6wmb","name":"Rise","kind":"block","parent":"n_tr6bzn","props":{"target":"n_6xr5gy","prop":"y","from":24,"to":0,"t0":12.6,"t1":13.4,"ease":{"spring":{"bounce":0}}}},{"id":"n_ay2g26","name":"Rise","kind":"block","parent":"n_tr6bzn","props":{"target":"n_hxm32e","prop":"y","from":24,"to":0,"t0":12.8,"t1":13.6,"ease":{"spring":{"bounce":0}}}},{"id":"n_j7iji5","name":"Rise" … (176 more characters)

**Agent:** Blocks are correct (my misread). Now rendering full-size stills to check details.

21. `klein_render_image` `{"doc": "landing.klein", "target": "n_tr6bzn", "t": 14.5, "max_px": 1280}`
   - result: {"width":1280,"height":720,"rev":6,"t":14.5} [1 image]
22. `klein_render_image` `{"doc": "landing.klein", "target": "n_tr6bzn", "t": 2.6, "max_px": 1280}`
   - result: {"width":1280,"height":720,"rev":6,"t":2.6} [1 image]
23. `klein_apply` `{"doc": "landing.klein", "label": "Soften stage shadow and bloom", "ops": [{"op": "set", "id": "n_hdf3jb", "props": {"shadow": 0.25, "bloom": 0}}]}`
   - result: {"rev":7,"applied":true,"refs":{},"summary":{"created":0,"updated":1,"moved":0,"deleted":0},"changes":[{"id":"n_hdf3jb","name":"Stage","change":"set","props":["shadow","bloom"]}],"changes_truncated":false,"issues":[]}
24. `klein_render_image` `{"doc": "landing.klein", "target": "n_tr6bzn", "t": 6.6, "max_px": 1280}`
   - result: {"width":1280,"height":720,"rev":7,"t":6.6} [1 image]
25. `klein_render_image` `{"doc": "landing.klein", "target": "n_tr6bzn", "t": 10.5, "max_px": 1280}`
   - result: {"width":1280,"height":720,"rev":7,"t":10.5} [1 image]
26. `klein_apply` `{"doc": "landing.klein", "label": "Retime pricing scroll and card stagger", "ops": [{"op": "set", "id": "n_k5do4y", "props": {"t0": 7.1, "t1": 8.3}}, {"op": "set", "id": "n_iy37mj", "props": {"t0": 7.7, "t1": 8.4}}, {"op": "set", "id": "n_j7iji5", "props": {"t0": 7.7, "t1": 8.4, "from": 60}}, {"op": "set", "id": "n_lvbk4k", "props": {"t0": 7.9, "t1": 8.6}}, {"op": "set", "id": "n_quefov", "props": {"t0": 7.9, "t1": 8.6, "from": 60}}, {"op": "set", "id": "n_kextcz", "props": {"t0": 8.1, "t1": 8.8}}, {"op": "set", "id": "n_6bbihn", "props": {"t0": 8.1, "t1": 8.8, "from": 60}}]}`
   - result: {"rev":8,"applied":true,"refs":{},"summary":{"created":0,"updated":7,"moved":0,"deleted":0},"changes":[{"id":"n_k5do4y","name":"Scroll to pricing","change":"set","props":["t0","t1"]},{"id":"n_iy37mj","name":"Fade in","change":"set","props":["t0","t1"]},{"id":"n_j7iji5","name":"Rise","change":"set","props":["t0","t1","from"]},{"id":"n_lvbk4k","name":"Fade in","change":"set","props":["t0","t1"]},{"i … (254 more characters)
27. `klein_export` `{"doc": "landing.klein", "target": "n_tr6bzn", "format": "png", "t": 2.6, "save_as": "still-01-hero.png"}`
   - result: {"path":"klein-out/still-01-hero.png","rev":8,"t":2.6,"width":1920,"height":1080}
28. `klein_render_image` `{"doc": "landing.klein", "target": "n_tr6bzn", "frames": [6.8, 7.5, 7.9, 8.2, 8.5, 9], "columns": 3, "max_px": 1800}`
   - result: {"width":1800,"height":736,"rev":8,"times":[6.8,7.5,7.9,8.2,8.5,9],"duration":15,"fps":30} [1 image]
29. `klein_render_image` `{"doc": "landing.klein", "target": "n_tr6bzn", "frames": [0.3, 0.7, 1, 1.4, 1.7, 2.2], "columns": 3, "max_px": 1800}`
   - result: {"width":1800,"height":736,"rev":8,"times":[0.3,0.7,1,1.4,1.7,2.2],"duration":15,"fps":30} [1 image]

**Agent:** Hero, scroll and stagger all read correctly. Running lint, saving stills, then exporting the MP4.

30. `klein_check` `{"doc": "landing.klein", "target": "n_tr6bzn"}`
   - result: {"rev":8,"issues":[{"code":"reduced-motion","id":"n_tr6bzn","name":"Tidewell Launch","message":"it moves; name a calmer scene as reducedMotion for people who ask for less motion","hint":"Make a calmer copy of the scene and set reducedMotion on this one to its id.","advisory":true}]}
31. `klein_export` `{"doc": "landing.klein", "target": "n_tr6bzn", "format": "png", "t": 6.4, "save_as": "still-02-features.png"}`
   - result: {"path":"klein-out/still-02-features.png","rev":8,"t":6.4,"width":1920,"height":1080}
32. `klein_export` `{"doc": "landing.klein", "target": "n_tr6bzn", "format": "png", "t": 10.5, "save_as": "still-03-pricing.png"}`
   - result: {"path":"klein-out/still-03-pricing.png","rev":8,"t":10.5,"width":1920,"height":1080}
33. `klein_export` `{"doc": "landing.klein", "target": "n_tr6bzn", "format": "png", "t": 14.5, "save_as": "still-04-title.png"}`
   - result: {"path":"klein-out/still-04-title.png","rev":8,"t":14.5,"width":1920,"height":1080}
34. `klein_export` `{"doc": "landing.klein", "target": "n_tr6bzn", "format": "mp4", "save_as": "tidewell-launch.mp4"}`
   - result: {"job":"db4169b3b6ed99a6","state":"queued","frames":450,"width":1920,"height":1080,"path":"klein-out/tidewell-launch.mp4"}
35. `klein_job` `{"id": "db4169b3b6ed99a6", "wait_seconds": 25}`
   - result: {"id":"db4169b3b6ed99a6","state":"running","frame":423,"frames":450,"path":"klein-out/tidewell-launch.mp4","encoder":"h264_nvenc"}
36. `klein_job` `{"id": "db4169b3b6ed99a6", "wait_seconds": 25}`
   - result: {"id":"db4169b3b6ed99a6","state":"done","frame":450,"frames":450,"path":"klein-out/tidewell-launch.mp4","encoder":"h264_nvenc","seconds":29.85,"bytes":10917387,"duration":15}

**Agent:** The 15-second launch video is exported to `klein-out/tidewell-launch.mp4`: 1920×1080, 30 fps, H.264, 450 frames, about 10.9 MB. The export job finished, but its status doesn't say whether the file has a sound track, and I have no tool that can open the file to check. The soundtrack is set up in the scene, but I couldn't confirm it actually made it into the MP4.

**What happens in the video** (scene "Tidewell Launch", in `landing.klein`):
- **0–4.4 s, hero:** the camera moves in from the left toward the laptop. The laptop shows the actual "Tidewell Landing" frame (`n_kafkhj`), not a copy. The headline fades and rises in at 0.4 s, and the two buttons follow at 1.3 s with a slight spring.
- **4.4–7.1 s, features:** the screen scrolls to the features section while the camera drifts right.
- **7.1–12.2 s, pricing:** the screen scrolls to pricing and the three cards fade and rise in one after another (7.7, 7.9 and 8.1 s). The camera keeps drifting and then settles front-on.
- **12.2–15 s, title card:** a sea-green card fades over the laptop. The logo mark and "Tidewell", the tagline, and a coral "Start your free trial" button with "Free for teams up to 5 · No card required" come in one after another.
- **Sound:** `music.wav` plays from 0 to 15 s, with a 0.3 s fade-in and a 2.5 s fade-out at the end.

I checked it with filmstrips around each section and the hand-offs between them, plus full-size stills, and fixed what was wrong: the camera first cropped the top of the screen, the silver laptop looked washed out (now graphite), the floor shadow was too strong, and the pricing area sat empty for too long before the cards came in.

OUTPUT
- Files in `klein-out/`: `tidewell-launch.mp4`, `still-01-hero.png` (2.6 s), `still-02-features.png` (6.4 s), `still-03-pricing.png` (10.5 s), `still-04-title.png` (14.5 s)
- Imported audio asset: `ba30b924…5e0c3a`
- Scene `n_tr6bzn`; stage `n_hdf3jb`; camera `n_weuzvn`; laptop `n_xhculg` (shows `n_kafkhj`); audio `n_o37hqb`
- Camera moves: `n_ain34a`, `n_qaahp6`, `n_bwyufb`. Scrolls: `n_u24syk`, `n_k5do4y`
- Hero animations: `n_b2lwyc`, `n_u5476d`, `n_ekhke5`, `n_jqxpqx`. Pricing cards: `n_iy37mj`, `n_j7iji5`, `n_lvbk4k`, `n_quefov`, `n_kextcz`, `n_6bbihn`
- Title card `n_ym5jj5` (brand `n_6xr5gy`, mark `n_ixve3g`, wordmark `n_vkf2mg`, tagline `n_hxm32e`, button group `n_7ud2kp`, button `n_teders`, note `n_32a36d`); card fade `n_qr6o5c`; title items' fade/rise blocks `n_cjwn2w`, `n_vl6wmb`, `n_zjmgsm`, `n_ay2g26`, `n_atirfu`, `n_6fq6js`
- The landing page itself is unchanged; it is only animated inside the video.

FRICTION
- **No refused calls and no errors.** Every apply went through without issues.
- **Thin line on the laptop screen that I couldn't remove:** in every preview, from every camera angle, a faint horizontal line crosses the screen about 1,025 page pixels below the top of what's showing. It stays fixed on the screen rather than on the page, so it looks like a seam in the renderer, and nothing in the document affects it. I couldn't check whether it is also in the PNGs and MP4, because no tool can show me exported files.
- **Couldn't check the export:** there is no tool to open or probe the exported MP4 or PNGs (sound track, frames, the line above). The job's status reports frames, encoder and size, but nothing about audio.
- **Camera framing took guesswork:** `suggest_camera` frames the whole laptop, and its lookAt points don't say which one is the screen's centre. It took three rounds of filmstrips to frame the screen. My first moves used `orbit`, which cut off the top of the screen, so I switched to `through` paths.
- **Undocumented: how much page the screen shows.** The docs don't say how many page pixels fit on the laptop screen; I estimated about 1,100 from renders and set the scroll stops from that.
- **Undocumented: what an animation shows before it starts.** It holds its starting value, so the pricing cards are invisible until their animation begins. That left the pricing area under the heading empty while the features section was on screen. My workaround was to bring the pricing scroll and the cards forward; about 1.5 s of that empty area is still visible.
- **Advisory I didn't act on:** `klein_check` suggests adding a calmer `reducedMotion` version of the scene. I skipped it, because it doesn't affect a video file.
- **What I'm still unhappy with:**
  - The built-in laptop's keyboard area is plain flat grey, and the floor shadow sits a little oddly behind the laptop.
  - In the first ~2 s the headline animation is fairly small on screen, because the camera is still far back.
  - There are glare hot spots on the bezel in some frames.
  - The faint line on the screen described above.


36 tool calls; $1.14; 213 s.
