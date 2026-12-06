# 17 NAS controls: Home controls and NAS controls, every interface like a settings menu

Worked in the session that wrote it (owner, 2026-11-03: it should have its own task folder, but the same session). On "start" in a new session: read this and NOTES.md, then work.

## Goal

Owner, 2026-11-03: add port controls as their own button under Controls, split into home controls and NAS
controls, for more direct command over the NAS, perhaps listing every interface like a settings menu. He also
said he no longer uses the pink port, so it should be disabled.

Menu > Apps > Controls becomes two buttons:
- Home controls: today's switches (mics, keyboard, DMX light, light look, TV,
  Google speakers), unchanged.
- NAS controls: one row per interface, live state, OK toggles where it can:
  audio outputs (green, blue, pink jacks; HDMI/optical), audio inputs (mics,
  Akai, M-Audio), USB devices (DMX cable, remote dongle, mic receivers),
  network (link, IP), disks (RAID fill, health), services (speaker DSP,
  light show, Google speakers, music video fetch).

## What exists (look before you build)

- Controls today: nas-tv apps.py CONTROLS + toggle(); root switches go through
  the remote helper (remote.py set_state, <IP-12ca17>:8232). The menu's third
  column (sub_rows, "c:" rows) draws them; docs/remote.md "Row ids".
- Jacks: nas-audio speakers.py (DSP channels 0/1 green, 2/3 pink-red, 4/5
  blue, 6/7 HDMI) with test gates per channel; outputs/hdmi.conf; docs/audio.md,
  docs/speakers.md. Pink is unused now (Edifiers moved to blue+green).
- USB: the usb skill (name devices, never ports). Disks: homelab skill.

## Constraints

- tools/menucheck.py and tools/roomstate.py (nas-tv) cover every new switch,
  same commit (nas-tv CLAUDE.md "Devices in the room").
- 10-foot TV: big rows, OK toggles, left/right steps; follow web-teca ui.md.
- Switching a jack off is a DSP gate (no codec re-pin, no sound cut).
- Read-only rows are fine for things that should not be switched from a couch
  (disks, network): state only.

## Done when

<NAME-25f947> opens Controls, picks NAS controls, sees every interface with its live
state, switches the pink jack off and on, and Home controls work as before.

## Where we were

2026-11-03 afternoon. Rolands on the TV's optical out (fronts), Edifiers on
blue+green (rears), sub on blue; Optical sync 115 ms by ear; the DSP buffers
just grew to stop a hiss. <NAME-25f947> wants more direct command of the NAS.

Writer: <HOST-763cdc>-608543
