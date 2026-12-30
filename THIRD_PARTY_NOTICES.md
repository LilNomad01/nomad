# Third-party notices

## OpenUltron and OpenJarvis (Apache License 2.0)

Parts of the NOMAD's voice and core behavior are adapted from **OpenUltron**
(https://github.com/codeWithNitish01/OpenUltron, commit 997ff41, 2026-12-17),
Copyright 2026 Nitish. OpenUltron is itself a derivative of **OpenJarvis**
(https://github.com/open-jarvis/OpenJarvis, commit 89d48f9), Copyright The OpenJarvis Authors and
contributors, Hazy Research and the Scaling Intelligence Lab, Stanford University. Both are licensed
under the Apache License, Version 2.0. The license text and OpenUltron's NOTICE file are kept unchanged
in `third_party/openultron/LICENSE` and `third_party/openultron/NOTICE`.

The NOMAD is not affiliated with or endorsed by the OpenUltron or OpenJarvis authors or by Stanford University.

What was adapted (rewritten in TypeScript for the browser and Portuguese; modified):

| NOMAD file | From | What |
|---|---|---|
| `apps/web/app/wake.ts` | `src/ultron/ultron_desktop.py` (`_WAKE_PREFIX`, `_WAKE_ANY`, `is_echo`, follow-up window) | wake word with a follow-up window; own-voice echo rule (70% of words) |
| `apps/web/lib/agent-state.ts`, `apps/web/app/core.tsx` | `frontend/src/lib/orbStates.ts` (`resolveOrbState`, `DONE_MS`) | a short "done" beat after a real event, and its priority among states |
| `packages/shared/src/desktop-intent.ts` | the idea of quick local intents in `ultron_desktop.py` | plain spoken orders done without the language model |

Not used: OpenUltron's models, servers, LLM engines, the Edge TTS voice (`ultron_voice.py`; the NOMAD keeps
ElevenLabs), the WebGL2 neural orb renderer (`neuralOrb.ts`; the NOMAD keeps its own core and look), the
humanoid head scan, and the WeSpeaker voice model (see below).

## Voice identification (planned, not shipped)

OpenUltron's `voice_id.py` uses the WeSpeaker ResNet34 model trained on VoxCeleb
(https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM), licensed CC BY 4.0. If the NOMAD adopts it,
this file will carry that attribution as the model's license requires.

## Freefall (MIT License)

Parts of the NOMAD's Mac control are adapted from **Freefall** (https://github.com/walidboulanouar/freefall,
commit 67d3757, 2026-12-19), Copyright (c) 2026 Freefall contributors, licensed under the MIT License. The license
text is kept unchanged in `third_party/freefall/LICENSE`. The NOMAD is not affiliated with or endorsed by its authors.

What was adapted (rewritten in Swift and TypeScript; modified):

| NOMAD file | From | What |
|---|---|---|
| `apps/desktop/desktop.swift` (`startEscWatch`, `interrupt`) | `src/freefall/safety/killswitch.py`, `src/freefall/act/interrupt.py` | Esc twice within 1 s stops the action in progress; listen-only, never blocks the key |
| `apps/desktop/desktop.swift` (`nativeState`, `askPermission`) | `app/Sources/FreefallCore/InputReadiness.swift`, `src/freefall/app_status.py` | the app reads its own macOS grants (not the terminal's) and names the missing switch |
| `packages/shared/src/desktop-intent.ts` | `src/freefall/instant.py` | a small grammar matched before any model call; anything longer goes to the brain |
| `apps/desktop/executor.mjs` (`app_open`, `volume_set`) | the "verify, don't assume" rule of `src/freefall/act/executor.py` | an action is reported done only after macOS confirms it |
| `apps/desktop/desktop-pilot.mjs` (`gate`) | `src/freefall/safety/gate.py` (send combos, Return in chat/text areas vs. search and address fields, risky target names, password fields, document apps) | what asks the owner before it runs, and what never runs |
| `apps/desktop/desktop-pilot.mjs` (retry rule) | `src/freefall/brain/loop.py` (`_repeats`) and `src/freefall/act/executor.py` | a failed step is tried once another way and then stops; the same list repeated is refused (server) |

Not used: Freefall's model providers and planners (`decide/*`, `providers/*`, `brain/*`), its capture pipeline,
its MCP server and its telemetry. The NOMAD keeps the GPT in the cloud as its only brain.

## Peekaboo (MIT License)

The NOMAD Pilot drives the Mac through the **Peekaboo** command-line tool (https://github.com/openclaw/Peekaboo,
Copyright (c) 2025 Peter Steinberger, MIT License), installed separately on the owner's Mac (Homebrew or npm). The
NOMAD does not copy its code; `apps/desktop/desktop-pilot.mjs` calls its documented commands (`see --tree
--no-screenshot --json`, `click --on`, `type`, `set-value`, `press`, `scroll`, `menu click`, `window focus`) and reads
its JSON (`ui_elements`, `snapshot_id`, `coordinate_context`).

## E2B Desktop SDK (`@e2b/desktop`)
MIT License, Copyright (c) 2025 FOUNDRYLABS, INC. Used as a library by the NOMAD Cloud Computer. The noVNC viewer it starts runs inside E2B's virtual machine and is not distributed by the NOMAD.

## Vercel Sandbox SDK (`@vercel/sandbox`) and screen-relay (`screen-relay`)
Both Apache License 2.0 (Vercel Inc. / Vercel Labs). Used as libraries by the NOMAD Cloud Computer. screen-relay's engine links x264 (GPL-2.0-or-later); it is built and run only inside the Vercel Sandbox virtual machine and is not distributed by the NOMAD.

The live view page in `apps/web/public/computer-viewer/` is screen-relay's viewer (Apache License 2.0), modified by `scripts/gen-computer-viewer.mjs`: it connects to the computer named in the address, limited to `*.vercel.run` and this machine, and is served by the NOMAD.
