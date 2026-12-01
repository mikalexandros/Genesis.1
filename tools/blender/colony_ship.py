"""Colony ship: radiation shield, turning habitat drum, cargo ring, tank farm, radiator wings, three-engine drive.
Regenerate: /tmp/claude-0/bpyenv/bin/python tools/blender/colony_ship.py [--preview]"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import genesis_kit as K  # noqa: E402

K.reset()
M = K.palette()

# Forward shield and command section.
K.lathe([(5.0, 0.0001), (4.85, 0.9), (4.6, 1.5), (4.5, 1.55)], mat=M['grey'], seg=32, cap_end=True)
K.cyl(0.55, 1.0, (4.0, 0, 0), 'X', M['hull'], 24)
# Habitat drum (turns): drum, end caps, window bands.
K.cyl(1.35, 2.2, (2.2, 0, 0), 'X', M['hull'], 40, group='spin', bevel=0.03)
K.cyl(1.38, 0.16, (1.3, 0, 0), 'X', M['gold'], 40, group='spin')
K.cyl(1.38, 0.16, (3.1, 0, 0), 'X', M['gold'], 40, group='spin')
for x in (1.75, 2.2, 2.65):
    K.cyl(1.36, 0.05, (x, 0, 0), 'X', M['window'], 40, group='spin', cap=False)
# Spine, cargo ring and tank farm.
K.cyl(0.32, 7.0, (-1.4, 0, 0), 'X', M['grey'], 16)
for k in range(8):
    a = k * math.pi / 4
    y, z = math.cos(a), math.sin(a)
    K.box((1.3, 0.6, 0.55), (0.2, 0.75 * y, 0.75 * z), M['orange'] if k % 3 == 0 else M['hull2'], rot=(a, 0, 0), bevel=0.02)
for x in (-1.6, -2.7):
    for k in range(6):
        a = k * math.pi / 3 + 0.3
        K.sphere(0.5, (x, 0.85 * math.cos(a), 0.85 * math.sin(a)), M['gold'], 20, 10)
# Radiators.
for s in (-1, 1):
    K.box((2.4, 2.2, 0.04), (-1.2, s * 2.3, 0), M['radiator'])
    K.strut((-1.2, s * 0.3, 0), (-1.2, s * 1.2, 0), 0.06, M['dark'])
# Drive: thrust frame and three engines.
K.cyl(1.1, 0.25, (-4.0, 0, 0), 'X', M['dark'], 24)
for k in range(3):
    a = k * 2 * math.pi / 3
    y, z = 0.6 * math.cos(a), 0.6 * math.sin(a)
    K.lathe([(-4.1, 0.2), (-4.4, 0.28), (-5.0, 0.5)], (0, y, z), mat=M['dark'], seg=20)
    K.cyl(0.44, 0.02, (-4.98, y, z), 'X', M['engine'], 16)
K.light((5.0, 0, 0), M['strobe'], 0.07)
K.light((-1.2, -3.45, 0), M['nav_red'], 0.07)
K.light((-1.2, 3.45, 0), M['nav_green'], 0.07)

K.finalize('colony-ship', uv_density=3.0, ao=True)
