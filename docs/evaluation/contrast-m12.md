# Contrast issues on the eval's four sample files (M12)

`klein_check` reports text contrast below WCAG 2.2 AA (1.4.3): 4.5:1, or 3:1 for text from 24px (18.66px bold).
It reports only what it can know: a text over an image, a gradient, a rotated layer, a shape that covers only part
of it, or nothing opaque, is not judged, and text inside a disabled control is exempt (as 1.4.3 says).

Every row below was checked by hand (M12): the text's own fill, the layers under it (the chain of frames and, for
run 2's Library page, the "Backdrop" rect painted first), the size and weight (all are normal text: under 18.66px),
and the ratio recomputed independently from the two colours. All 30 are real failures. Translucent layers are
composited (run 3's tab bar is #FBF9F5 at 95 % over #F7F4EE). Five found before the disabled-control exemption were
the labels of run 4's two disabled buttons and its disabled text input, now not reported. One found before a shape
that covers only part of a text was treated as unknown was run 1's "Tag Text": white measured against the light
"Eyebrow" pill behind it, when its own dark pill (#1F6F6B, about 6:1) is under it; a false positive, now judged
against its pill and passing.

`packages/host/test/a11y-samples.test.ts` checks that the samples report exactly these ids.

| File | Id | Text | Size / weight | Text colour | Under it | Ratio | Under it, from |
|---|---|---|---|---|---|---|---|
| run2-app | `n_htnl5k` | "Day" | 13px / 500 | #A9AFAB | #FFFFFF | 2.23:1 | frame:"Weekly Chart"[#FFFFFF] |
| run2-app | `n_ufmqwb` | "Day" | 13px / 500 | #A9AFAB | #FFFFFF | 2.23:1 | frame:"Weekly Chart"[#FFFFFF] |
| run2-app | `n_svaj6x` | "Group Reminders" | 13px / 700 | #6A746F | #F5F3EC | 4.36:1 | frame:"04 Settings"[#F5F3EC] |
| run2-app | `n_usiv44` | "Group App" | 13px / 700 | #6A746F | #F5F3EC | 4.36:1 | frame:"04 Settings"[#F5F3EC] |
| run2-app | `n_iaf3rs` | "Body" | 15px / 400 | #6A746F | #F5F3EC | 4.36:1 | frame:"05 Empty State"[#F5F3EC] |
| run2-app | `n_36f6eu` | "Body" | 16px / 400 | #6A746F | #F5F3EC | 4.36:1 | frame:"01 Onboarding"[#F5F3EC] |
| run2-app | `n_4zmadt` | "Label Status Bar" | 13px / 700 | #6A746F | #E9E6DD | 3.88:1 | a layer behind it ("Backdrop" rect) |
| run2-app | `n_ninllc` | "Label Top App Bar" | 13px / 700 | #6A746F | #E9E6DD | 3.88:1 | a layer behind it ("Backdrop" rect) |
| run2-app | `n_glmyte` | "Label Tab Bar" | 13px / 700 | #6A746F | #E9E6DD | 3.88:1 | a layer behind it ("Backdrop" rect) |
| run2-app | `n_ntlrqz` | "Label List Row" | 13px / 700 | #6A746F | #E9E6DD | 3.88:1 | a layer behind it ("Backdrop" rect) |
| run2-app | `n_ekg3qr` | "Label Primary Button" | 13px / 700 | #6A746F | #E9E6DD | 3.88:1 | a layer behind it ("Backdrop" rect) |
| run2-app | `n_x73fbm` | "Label Card" | 13px / 700 | #6A746F | #E9E6DD | 3.88:1 | a layer behind it ("Backdrop" rect) |
| run3-launch | `n_ktqmww` | "Date" | 13px / 500 | #8A8175 | #F7F4EE | 3.49:1 | frame:"Quillmark Home"[#F7F4EE] |
| run3-launch | `n_gw74o6` | "Search placeholder" | 16px / 400 | #8A8175 | #ECE6DC | 3.09:1 | frame:"Search"[#ECE6DC] |
| run3-launch | `n_r54k2q` | "Pinned label" | 13px / 700 | #8A8175 | #F7F4EE | 3.49:1 | frame:"Quillmark Home"[#F7F4EE] |
| run3-launch | `n_4vjq65` | "Recent label" | 13px / 700 | #8A8175 | #F7F4EE | 3.49:1 | frame:"Quillmark Home"[#F7F4EE] |
| run3-launch | `n_p23eey` | "text" | 12px / 400 | #A39A8E | #FFFFFF | 2.77:1 | frame:"Note list"[#FFFFFF] |
| run3-launch | `n_7kizrl` | "text" | 12px / 400 | #A39A8E | #FFFFFF | 2.77:1 | frame:"Note list"[#FFFFFF] |
| run3-launch | `n_xppc4j` | "text" | 12px / 600 | #A87612 | #FFFFFF | 3.99:1 | frame:"Note list"[#FFFFFF] |
| run3-launch | `n_rrlyxf` | "text" | 12px / 400 | #A39A8E | #FFFFFF | 2.77:1 | frame:"Note list"[#FFFFFF] |
| run3-launch | `n_jqunyg` | "text" | 11px / 600 | #C2552D | #FBF9F5 | 4.30:1 | frame:"Tab bar"[#FBF9F5F2] |
| run3-launch | `n_xend4f` | "text" | 11px / 500 | #9A9186 | #FBF9F5 | 2.94:1 | frame:"Tab bar"[#FBF9F5F2] |
| run3-launch | `n_zrfnam` | "text" | 11px / 500 | #9A9186 | #FBF9F5 | 2.94:1 | frame:"Tab bar"[#FBF9F5F2] |
| run3-launch | `n_fsu4c3` | "text" | 11px / 500 | #9A9186 | #FBF9F5 | 2.94:1 | frame:"Tab bar"[#FBF9F5F2] |
| run4-system | `n_e7jcch/n_m34ok6` | "Label" | 14px / 600 | #FFFFFF | #D93D42 | 4.47:1 | frame:"Button / Danger / M"[#D93D42] |
| run4-system | `n_iz5755/n_m34ok6` | "Label" | 12px / 600 | #FFFFFF | #D93D42 | 4.47:1 | frame:"Button / Danger / S"[#D93D42] |
| run4-system | `n_i3zq35` | "Value" | 14px / 400 | #7A8394 | #FFFFFF | 3.82:1 | frame:"Field"[#FFFFFF] |
| run4-system | `n_nmluxv/n_i3zq35` | "Value" | 14px / 400 | #7A8394 | #FFFFFF | 3.82:1 | frame:"Field"[#FFFFFF] |
| run4-system | `n_r73y22/n_kjxrpu` | "Helper" | 12px / 400 | #D93D42 | #FFFFFF | 4.47:1 | frame:"Section / Text input"[#FFFFFF] |
| run4-system | `n_psxesp/n_p6uu2n` | "Tag label" | 12px / 600 | #14A06B | #FFFFFF | 3.35:1 | frame:"Card / Live telemetry"[#FFFFFF] |
