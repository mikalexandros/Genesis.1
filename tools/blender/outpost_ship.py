"""Outpost ship: cargo frame carrying a surface lander and habitat modules, tanks, solar arrays, single drive.
Regenerate: /tmp/claude-0/bpyenv/bin/python tools/blender/outpost_ship.py [--preview]"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import genesis_kit as K  # noqa: E402

K.reset()
M = K.palette()

# Lander docked at the nose: descent stage, legs, ascent cabin.
K.cyl(0.55, 0.5, (3.0, 0, 0), 'X', M['gold'], 8)
K.lathe([(3.25, 0.45), (3.55, 0.42), (3.85, 0.2), (3.9, 0.0001)], mat=M['hull'], seg=20)
for k in range(4):
    a = k * math.pi / 2 + math.pi / 4
    y, z = math.cos(a), math.sin(a)
    K.strut((2.9, 0.5 * y, 0.5 * z), (2.4, 0.95 * y, 0.95 * z), 0.03, M['grey'])
    K.cyl(0.1, 0.03, (2.38, 0.97 * y, 0.97 * z), 'X', M['grey'], 10)
K.box((0.08, 0.06, 0.05), (3.6, 0.35, 0.12), M['window'])
# Cargo frame with two habitat modules (white) and supply crates.
K.cyl(0.25, 0.5, (2.5, 0, 0), 'X', M['grey'], 12)
K.truss((2.3, 0, 0), (-1.6, 0, 0), 0.7, M['dark'], 6)
for s in (-1, 1):
    K.cyl(0.42, 1.5, (1.2, s * 0.8, 0), 'X', M['hull'], 20, bevel=0.02)
    K.cyl(0.44, 0.1, (1.2, s * 0.8, 0), 'X', M['gold'], 20)
    K.box((0.8, 0.5, 0.5), (-0.4, s * 0.68, 0), M['orange'], bevel=0.02)
    K.box((0.8, 0.5, 0.5), (-0.4, 0, s * 0.68), M['hull2'], bevel=0.02)
# Tanks, arrays, drive.
for k in range(3):
    a = k * 2 * math.pi / 3
    K.sphere(0.42, (-2.1, 0.5 * math.cos(a), 0.5 * math.sin(a)), M['gold'], 18, 9)
for s in (-1, 1):
    K.solar_wing((-2.1, 0, s * 0.6), (0, 0, s), 2.4, 0.8, M['solar'], M['dark'], 3, normal=(0, 1, 0))
K.cyl(0.4, 0.3, (-2.8, 0, 0), 'X', M['grey'], 20)
K.lathe([(-2.95, 0.15), (-3.2, 0.22), (-3.7, 0.45)], mat=M['dark'], seg=20)
K.cyl(0.4, 0.02, (-3.69, 0, 0), 'X', M['engine'], 20)
K.light((2.3, -1.25, 0), M['nav_red'], 0.05)
K.light((2.3, 1.25, 0), M['nav_green'], 0.05)

K.finalize('outpost-ship', uv_density=3.0, ao=True)
