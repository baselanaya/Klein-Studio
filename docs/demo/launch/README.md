# Launch video

`tidewell-launch.mp4` is a 15 second launch video for Tidewell, a fictional scheduling app: its real landing page
on a 3D laptop, the camera moving and the page scrolling through the hero, the features and the pricing, then a
title card, with music. 1920 × 1080, 30 fps, H.264 with AAC sound.

An agent made the scene through the Klein Studio MCP tools alone, in the M16 benchmark: brief 6 (launch video with
music), run 2, $1.14 and 36 tool calls. `transcript.md` is that run, unchanged. The four stills are at the times
the agent chose: 2.6 s (hero), 6.4 s (features), 10.5 s (pricing) and 14.5 s (title card).

The agent's own export had a thin line across the laptop's screen, which it reported in its friction list: the
default floor cut through the laptop's lid, and the lid's shadow on it drew the line. After that was fixed, the
video and the stills were exported again from the agent's file, unchanged, through `klein_export` as the agent ran
it. The floor's shadow now lies under the laptop, so it differs from the agent's export there too.
