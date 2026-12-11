# V Edit — Video Studio

Lightweight, fully local Windows video editor (Angular + Tauri + Rust + FFmpeg). Built for lyric videos (Tamil + English) but works for any video. No cloud, no account, no AI, no subscription.

## Install (users)
Run `V Edit_1.0.0_x64-setup.exe`. It installs per-user (no admin). Needs Windows 10/11 with WebView2 (built in on Win 11 and updated Win 10). FFmpeg is bundled.

## Build the installer
A Windows `.exe` must be built on Windows.
**Easiest:** push this folder to GitHub → Actions → "Build Windows installer" → download the artifact.
**Locally (Windows):**
1. Install Node 22+, Rust (rustup), and Visual Studio Build Tools (C++).
2. Put `ffmpeg.exe` and `ffprobe.exe` (ffmpeg 6+; 7+ recommended) in `src-tauri/bin/`.
3. `npm ci` then `npx tauri build` → installer in `src-tauri/target/release/bundle/nsis/`.
Dev mode: `npx tauri dev`. UI-only (no export): `npm start`.

## Features
- CapCut-style layout: tool rail (Media, Lyrics, Text, Stickers, Filters, Transitions, Shorts), player, settings panel with tabs, Export dialog (Ctrl+E)
- Media library (video/image/audio), multitrack timeline, zoom, snap, undo/redo
- Trim, split (S), delete, repeat a part (L), duplicate (Ctrl+D), drag/rearrange
- Per clip: speed 0.25×–4× (sound keeps pitch), Fill / Whole / Blurred sides, zoom, move, darkness, use part of the file (Start here / End here)
- Filters gallery (13 looks), Adjust (brightness, contrast, saturation, hue, blur, B&W, sepia, vignette)
- 57 transitions in 7 groups (Seamless, Soft, Light, Slide and push, Wipe, Shape, Effect): both clips keep playing during the transition (no frozen frame); a clip with too little footage left slows down slightly instead of freezing
- Transition button between two clips on the timeline with a quick menu (recent ones first), and a Transitions panel with tiles that show each effect, search, groups and Favourites
- Motion: keyframes (size, position, turn, opacity) with ◆ marks on the timeline (K adds one), and picture animations In / Out / Loop (fade, grow, slide, turn, pop; Ken Burns slow zoom, pulse, heartbeat, float, swing, shake, spin) for pictures, clips and text
- Full-screen preview (F): only the video, as it will export; controls appear on mouse move
- Drag files from the media library onto any track (drop line shows where); Fill to next clip / Stretch to end of song; option for new pictures to fill the gap
- Text width and height can be stretched (side handles on the player, or Width / Height sliders); lyric tracks have Motion too (keyframes and loops)
- Effects layer (Effects tool, key 8): 23 effects over the video for a stretch of time — adjustment layer, black & white, colour cycle, dark corners, dreamy glow, shake, beat zoom pulse / flash / brightness, glitch, RGB split, VHS, film grain, old film, pixelate, mirror, cinema bars, light leaks, snow, petals, hearts, sparkles, rain, bokeh
- Cut out tab: crop, turn 90°, flip; shape masks (circle, rectangle, heart, star, diamond, soft edge, invert); green screen; blend modes (screen, add, overlay, multiply…)
- Voice and beats (no AI): singing shaded on the music, lyric lines snap to where singing starts, [ and ] jump there, Auto-place lines; beat marks on the ruler, cuts snap to beats
- Lyric lines: same look as the track, or their own look, animation and motion (e.g. the chorus); Use for all tracks
- Colour grade to all clips / this track / selected clips, Copy and Paste grade
- Lock any track; warning windows before New, Open, closing with unsaved work, deleting tracks or media, and big replace actions
- Project shapes 16:9, 9:16, 1:1, 4:5; every feature has an on/off switch
- Transparent PNG overlays stay see-through in the export
- Music visualizer: bars or a wave that move with the song, any colour, size and place
- Text and stickers on the video (Text row on the timeline), 12 text styles; each line of a text can appear at its own time with its own animation
- Click anything on the player (text, sticker, lyric track, card text, logo, picture) to move it, pull a corner to resize it, arrow keys to nudge; pictures can be picture-in-picture
- Two-colour text: gradient, *starred* words in an accent colour, own colour for line 2
- Lyric tracks: several tracks, each with its own place, look and animation; lines on different tracks show together; Spread lines over tracks
- Intro and end cards with their own font, look and animation; subtitle can appear after the title
- Logo and channel name anywhere on the frame, any size (2–60%)
- Music editing: pick a part on the waveform and cut or copy it (gap closes, lyrics follow), paste at the playhead, volume points, normalize, click-free cuts
- Copy and paste (Ctrl+C / Ctrl+V), pick several items with Ctrl+click
- Saved looks (My styles) for lyric tracks, texts and cards, kept for every project
- Six colour themes, large interface option, hover help on every control, shortcuts sheet (?) where every shortcut can be changed
- Audio: MP3/WAV, multiple tracks, waveforms, volume, fade in/out; video sound muted by default
- Lyrics: tap start / end / word (Enter, E, W), Karaoke (sung word colour and glow, or smooth left-to-right fill), Tanglish second line written from the Tamil (rule-based, no AI), word by word, two-line rows (| or Pair lines / Join / Split), import from song tags (text, LRC or timed SYLT), SRT and LRC import, SRT export
- Lyric animations: fade, slide, zoom in/out, blur, bounce, word by word (rising); exits: fade, slide, shrink, blur. The export uses the same drawing code as the player.
- 61 bundled fonts (16 Tamil), searchable font picker with Tamil preview and Favourites, your own font files
- Intro/outro cards, saved channel branding (name/logo/copyright)
- Shorts: multiple 9:16 shorts from one song, each with its own background
- Export MP4 720p/1080p/4K, 30/60 fps, wide or 9:16, 20-second test export, thumbnail, SRT, render queue, GPU encoder with CPU fallback
- Projects `.vedit`, autosave every 2 s, crash recovery, media relinking
- 2.4.1 warnings before closing V Edit, opening or starting a project, throwing away recovered work, deleting several things (or every delete), ripple delete, removing a Short, replacing lyrics, deleting a lyric line with word times, deleting all markers or a thumbnail layer, cancelling a render, closing a window with typed changes, changing the project shape; each with "Don't ask again" and a switch in Settings › Warnings
- 2.4.1 loading card while V Edit opens (logo, version, what it is doing; tells you plainly if FFmpeg is missing; switch); Settings has its own ⚙ icon (Ctrl+,) and a menu: Look, Editing, Warnings, Shortcuts, Export, Updates, About
- 2.4.1 asks for a name before export and before the first save when the project is still Untitled (suggests the intro card's song name); author: your name in Settings › About (or per project) goes into exported videos with the title and year
- 2.4.0 text: 14 new ways in (pop, drop and bounce, slam, wave, spin, flip, gather from all sides, split, wipe, stretch, elastic, shake, glow, neon flicker) and 9 new ways out (pop away, fall, spin out, scatter, slide out left / right, split apart, wipe away, flicker off); 23 ready-made animated titles (point at one to see it move), some with dust, petals, sparkles, smoke, fire or typewriter
- 2.4.0 clips: play backwards (sound too), freeze frame (hold the picture at the playhead 1–3 s, or a whole clip as a still), speed curves (slow-motion moment, speed up, slow down, slow ending, slow start, pulse, fast forward in the middle) that keep the clip's length
- 2.4.0 sound: separate a video's sound onto an audio track, fade handles on the selected clip, noise reduction, room / hall reverb and echo (in the export)
- 2.4.0 timeline markers with notes (M; drag, colours, list, copy as YouTube chapters); colour, gradient or pattern behind the clips (Project tab)
- 2.4.0 export: ready-made settings (YouTube 1080p / 60 fps / 4K, Shorts, Reels, Instagram 4:5, Facebook square, WhatsApp, WhatsApp status), fixed bitrate with the size per minute, export all Shorts at once
- 2.3.2 updates itself: V Edit checks GitHub when it starts and asks "Update now / Later / Skip this version" (never forced; switch and Check now in Settings › Updates). Updates are signed, so only real V Edit updates install. Each version tag publishes a GitHub Release with the installer
- 2.3.2 Thumbnail page: find the best frames of a video (sharp, well lit, colourful; no AI), fill the song name and credits from the project, Shorts version of the same design (other sizes keep the layout too), colours from the picture and colours that stand out with a contrast check, colour picker, advice (too many words, too small, low contrast, past the edge, the video-length corner, small subject; switch), YouTube and phone views (light / dark), brand kit (fonts, colours, logo, channel), one design for many songs, the thumbnail as a still at the start of the video (switch), frozen text effects (dust, petals, sand, ash, smoke, fire, shatter, ink…), cut-out PNG, copy a layer to other versions
- 2.3.0 pages like DaVinci Resolve: Media, Lyrics, Edit, Colour (hold Before), Audio (mixer), Thumbnail, Export (Shift+1…7; Simple switch keeps one page)
- 2.3.0 project safety: the last 20 saved versions of every project are kept in V Edit's own folder (⋯ › Older versions), plus each project's own unsaved backup; V Edit asks before saving an empty project over a file with work in it
- 2.3.0 text effects (in, out, and while on screen) for lyrics, titles and title cards: dust, sand, ash, shatter, petals (rose, jasmine, cherry, lotus), leaves, sparkles, water ripple, water drop, from behind an object, rise from the floor, smoke, fire edge, ink, typewriter, light sweep; underwater wave and standing on the floor with reflection; ready-made dust and petal versions; same in the export
- 2.3.0 transitions: Into the spot (pick an eye: the camera dives in and the next clip opens from it), Shape reveal (eye, circle, oval, heart, keyhole, window, door), Match cut (a spot on both clips); follow a moving spot, zoom, speed (smooth, fast at the end, spin), soft edge, blur, flash
- 2.3.0 Thumbnail page: layers (order, hide, lock, rename, duplicate, group, clip to the layer below), frame from the video (frame strip and frame steps), pictures, keep-sharp area and blur brush, cut out a person (draw around, brush, eraser) with sticker border, green screen, looks (black and white, two-colour), text with a colour per letter, hollow letters, 2 colours, box / pill / side lines, emoji, own icons, badges (pill, big number, date, corner label, subscribe), shapes, highlight brush (marker, neon, glow, underline, circle-around, arrow, banner), textures (lines, splash, brush, grunge, paper, light leak, fog, halftone, fades), outline / shadow / glow, 10 designs + save your own, up to 3 versions, JPG under 2 MB or PNG in YouTube, 4K, Shorts and Instagram sizes
- 2.2.0 timeline: fold rows away with 👁 (they still play and export), Lyrics focus, saved views; drag track names up or down (video tracks = layer order)
- 2.2.0 editing: clips stop at each other and at 0:00 (switch ⇤|, Alt passes through); box select, Shift+click range, select everything after the playhead (Ctrl+→), move a group together, ← / → nudge one frame (Shift = 1 s); ripple delete (Shift+Delete); zoom to fit (Shift+Z) and to the selection (Z); J K L play keys; undo list (last 50 changes)
- 2.2.0 player guides: centre lines with snap, smart guides to other items, X / Y % readout, align buttons, thirds grid, Shorts / Reels safe area (each has a switch; Alt turns snap off)
- 2.2.0 picture fit: small preview on Fill / Whole / Blurred sides, a note when the picture already has the frame's shape, picture-in-picture box with its own shape (16:9, 9:16, 1:1, 4:5) and Back to full screen
- 2.2.0 right-click menus on clips, texts, lyric lines, effects, track names, empty timeline, the player and media files, with their shortcuts
- 2.2.0 templates: save a text look, title design, colour grade, effect or effect pack, motion, cut out or transition; tile cards with live previews (hover plays), ★ favourites, click or drag onto an item, rename / update / duplicate / delete, Templates tool (key 9) with search, import and export; kept in V Edit's own folder so they stay after updates (My styles moved here)
- 2.2.0 export: buttons wait until the export is done, Preparing / Rendering % with time passed and left (also on the top Export button), Cancel, Play / Show in folder / Export again, plain error messages; the folder is tested before rendering (Windows Controlled folder access is named); Show in folder fixed for paths with spaces; default folder Videos\V Edit (or V Edit exports in your user folder)
- 2.2.0 project: Collect project (project, media and fonts copied into one folder), Find missing files in a folder, lyrics as .lrc, YouTube loudness switch (−14 LUFS), smooth preview copies for big (4K) videos

## Shortcuts
Press ? in the app to see them all and change any of them. Defaults: Space play/pause · J K L step back / stop / play faster · F full screen · Shift+K keyframe · [ ] singing starts · S split · Shift+L repeat · T add text · Delete remove · Ctrl+C/V copy/paste · Ctrl+Z/Y undo/redo · Ctrl+S save · Ctrl+O open · Ctrl+I import · Ctrl+E export · 1–9 switch tools · Ctrl+→ select after playhead · Ctrl+A select all · Shift+Delete ripple delete · Z / Shift+Z zoom · Enter/E/W tap lyric start/end/word · ←/→ seek (Shift = 5 s), move the selected item on the player, or (after clicking the timeline) move the picked clips one frame (Shift = 1 s)

## Known limits
- Tested: UI in a browser harness; render pipeline against real FFmpeg (Linux). Not yet run: the Tauri window and installer on Windows.
- Animated text is exported as short PNG frame lists, so long Karaoke songs take a little longer to prepare. Moving text (keyframes, loops) is exported frame by frame.
- The visualizer in the player follows the song's loudness; the export draws the real frequencies, so the bars move a little differently.
- Preview volume capped at 100%. Preview of some codecs may use an auto-made proxy.
- 4K depends on your hardware; export time depends on your PC.
