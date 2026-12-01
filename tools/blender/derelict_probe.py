"""Alien derelict probe: a dark faceted spindle inside a broken ring, curved vanes (one snapped off, drifting debris)
and faint teal glyph light — deliberately unlike the human hardware (no panels, no foil).
Regenerate: /tmp/claude-0/bpyenv/bin/python tools/blender/derelict_probe.py [--preview]"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import genesis_kit as K  # noqa: E402

K.reset()
hull = K.material('alien_hull', (1.0, 1.0, 1.0), 0.65, 0.32, K._image('alien', K.tex_alien()))
dark = K.material('alien_dark', (0.05, 0.05, 0.07), 0.9, 0.25)
glyph = K.material('glyph_teal', (0.02, 0.1, 0.1), 0.0, 0.3, None, (0.2, 1.0, 0.85), 4.0)

# Faceted spindle with a glowing seam and a sensor bulb at the nose.
prof = [(3.0, 0.0001), (2.4, 0.3), (1.2, 0.55), (0.0, 0.62), (-1.0, 0.5), (-2.2, 0.28), (-2.8, 0.0001)]
K.lathe(prof, mat=hull, seg=7)
for x in (0.9, -0.5):
    K.lathe([(x - 0.06, 0.62 if x < 0.5 else 0.6), (x + 0.06, 0.62 if x < 0.5 else 0.6)], mat=glyph, seg=7)
K.sphere(0.32, (3.0, 0, 0), dark, 7, 5, scale=(1.6, 1, 1))
K.sphere(0.12, (3.45, 0, 0), glyph, 8, 4)


def arc(R, r, a0, a1, x, tilt, mat, n=22):
    """A tube along a circular arc (radius R, plane ⟂ X tilted about Z by `tilt`) from angle a0 to a1."""
    pts = []
    for i in range(n + 1):
        a = a0 + (a1 - a0) * i / n
        y, z = R * math.cos(a), R * math.sin(a)
        pts.append((x + y * math.sin(tilt), y * math.cos(tilt), z))
    for p, q in zip(pts, pts[1:]):
        K.strut(p, q, r, mat, 6)
    return pts


# Broken ring (about 250°), with glyph studs; its snapped end trails debris.
pts = arc(1.7, 0.09, 0.4, 4.75, 0.2, 0.25, hull)
for i in range(2, len(pts) - 1, 4):
    K.sphere(0.07, pts[i], glyph, 6, 3)
for k, (dx, dy, dz, s) in enumerate(((0.3, 0.2, -0.25, 0.14), (0.7, 0.55, -0.1, 0.09), (1.2, 0.3, -0.45, 0.07))):
    end = pts[0]
    K.box((s * 2.2, s, s * 0.8), (end[0] + dx, end[1] + dy, end[2] + dz), hull, rot=(k * 0.9, k * 1.3, k * 0.4))
# Three curved vanes from the waist; the third snapped short.
for k, (length, ok) in enumerate(((2.3, True), (2.0, True), (0.7, False))):
    a = k * 2 * math.pi / 3 + 0.2
    y, z = math.cos(a), math.sin(a)
    root = (0.4, 0.55 * y, 0.55 * z)
    mid = (-0.5, (0.55 + length * 0.55) * y, (0.55 + length * 0.55) * z)
    tip = (-1.6 - length * 0.3, (0.6 + length) * y, (0.6 + length) * z)
    K.strut(root, mid, 0.07, dark, 5)
    if ok:
        K.strut(mid, tip, 0.05, dark, 5)
        K.sphere(0.11, tip, glyph, 8, 4)

K.finalize('derelict-probe', uv_density=2.0)
