# Chat 3D companion — office / house environment

Runtime diorama for `#/chat` **3D room mode** (avatar click or Inbox → Companion →
**3D companion**). The stage avatar frame is the room viewport — always anchored,
never a free-float bubble. Companion **Both** puts boy + girl inside that same
room — never a second env per character.

| File | Role |
| --- | --- |
| `office-env.glb` | Higgsfield **3D Jutsu** room shell + procedural stand-ins (~166 KiB) — Jade/Ink luxury lookdev (warm window glass + cove emissives, polished wood/metal) |
| `props/*.glb` | Meshy image→3D heroes, **locally compressed** (simplify + 256px WebP) — ~5 MiB total |

Raw Meshy exports were ~10 MiB each (~100 MiB set). Only compressed copies ship in `public/`. Runtime hides matching `PRP_*` stand-ins once a prop loads.

**Lighting:** Jutsu ships `LGT_*` + emissive `MAT_glass` / `MAT_cove` / `MAT_shade` / `MAT_screen`. `#/chat` strips authored lights (we own framing) and applies a matching three.js rig (warm key, cool fill, lamp practical, rim, ceiling wash + ACES).

**Snap markers** (authored as empties in Jutsu; runtime uses the constants in
`apps/web/src/lib/chatDeepAvatar3dEnv.ts`):

- `SNAP_desk` / `SNAP_chair` — Study / Work / DeskNap
- `SNAP_snack` — Eat
- `SNAP_sofa` — Idle sit
- `PATH_a` / `PATH_b` / `PATH_c` — Walk wander

PWA: `*.glb` under `chat-avatar/` stay SW-excluded (runtime fetch only).

Source scene: Higgsfield project **Chat companion office env**
(`4bdb8bd4-125a-40bc-9a05-298c9d576dca`).
