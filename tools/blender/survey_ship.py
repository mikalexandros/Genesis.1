"""Survey ship: sensor nose with a large dish, crew module, truss spine with foil tanks, radiator wings, fusion drive.
Regenerate: /tmp/claude-0/bpyenv/bin/python tools/blender/survey_ship.py [--preview]"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import genesis_kit as K  # noqa: E402

K.reset()
M = K.palette()

# Sensor nose and crew module.
K.lathe([(3.2, 0.0001), (3.0, 0.25), (2.6, 0.42), (2.0, 0.5)], mat=M['hull'], seg=24)
K.cyl(0.5, 1.4, (1.3, 0, 0), 'X', M['hull'], 24, bevel=0.02)
K.cyl(0.52, 0.12, (1.8, 0, 0), 'X', M['gold'], 24)
for i in range(5):
    K.box((0.14, 0.04, 0.07), (0.9 + i * 0.2, -0.49, 0.15), M['window'])
    K.box((0.14, 0.04, 0.07), (0.9 + i * 0.2, 0.49, 0.15), M['window'])
K.dish(0.75, 0.22, (1.4, 0, 1.05), 'Z', M['hull2'], 28)
K.strut((1.4, 0, 0.5), (1.4, 0, 1.05), 0.05, M['dark'])
K.strut((2.4, 0.3, 0.3), (2.9, 1.2, 0.8), 0.02, M['grey'])
K.strut((2.4, -0.3, -0.3), (2.9, -1.2, -0.8), 0.02, M['grey'])
# Spine with tanks.
K.truss((0.6, 0, 0), (-3.4, 0, 0), 0.45, M['dark'], 8)
for x in (-0.6, -1.6):
    for a in (0, math.pi / 2, math.pi, 3 * math.pi / 2):
        K.sphere(0.36, (x, 0.48 * math.cos(a), 0.48 * math.sin(a)), M['gold'], 18, 10)
# Radiator wings (edge-on to the drive), shield and drive.
for s in (-1, 1):
    K.box((1.6, 1.7, 0.035), (-2.5, s * 1.1, 0), M['radiator'], rot=(s * 0.2, 0, 0))
K.cyl(0.6, 0.12, (-3.4, 0, 0), 'X', M['grey'], 24)
K.cyl(0.32, 0.5, (-3.7, 0, 0), 'X', M['grey'], 20)
K.lathe([(-3.9, 0.22), (-4.2, 0.34), (-4.7, 0.62)], mat=M['dark'], seg=24)
K.cyl(0.55, 0.02, (-4.69, 0, 0), 'X', M['engine'], 24)
K.light((3.15, 0, 0), M['strobe'], 0.05)
K.light((-2.5, -1.9, 0.15), M['nav_red'], 0.05)
K.light((-2.5, 1.9, 0.15), M['nav_green'], 0.05)

K.finalize('survey-ship', uv_density=3.0, ao=True)
