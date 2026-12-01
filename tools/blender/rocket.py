"""Heavy launcher (nose +X): ogive fairing, two stages, interstage, grid fins, landing legs, engine cluster.
Regenerate: /tmp/claude-0/bpyenv/bin/python tools/blender/rocket.py [--preview]"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import genesis_kit as K  # noqa: E402

K.reset()
M = K.palette()

R = 0.5
ogive = [(5.6 + 1.6 * t, R * 1.08 * math.sqrt(max(0.0, 1 - t * t)) ** 1.15) for t in [i / 10 for i in range(11)]]
K.lathe([(5.0, R), (5.25, R * 1.08), (5.6, R * 1.08)] + ogive, mat=M['hull'], seg=32)
K.cyl(R, 1.8, (4.1, 0, 0), 'X', M['hull'], 32)                      # upper stage
K.cyl(R * 1.01, 0.7, (2.85, 0, 0), 'X', M['dark'], 32)              # interstage
K.cyl(R, 5.2, (-0.1, 0, 0), 'X', M['hull'], 32)                     # booster
for x in (1.5, -1.8):
    K.cyl(R * 1.01, 0.08, (x, 0, 0), 'X', M['grey'], 32)
K.cyl(R * 1.01, 0.5, (-2.45, 0, 0), 'X', M['grey'], 32)            # engine section
# Grid fins at the top of the booster and landing legs at the base.
for k in range(4):
    a = k * math.pi / 2
    y, z = math.cos(a), math.sin(a)
    K.box((0.06, 0.32, 0.3), (2.35, (R + 0.17) * y, (R + 0.17) * z), M['dark'], rot=(a, 0, 0))
    K.box((1.5, 0.08, 0.05), (-1.95, (R + 0.02) * y, (R + 0.02) * z), M['dark'], rot=(a, 0, 0))
# Engine bells.
K.lathe([(-2.7, 0.14), (-2.85, 0.16), (-3.1, 0.24)], (0, 0, 0), mat=M['dark'], seg=16)
for k in range(6):
    a = k * math.pi / 3
    K.lathe([(-2.7, 0.09), (-2.82, 0.1), (-3.0, 0.15)], (0, 0.3 * math.cos(a), 0.3 * math.sin(a)), mat=M['dark'], seg=12)
K.cyl(0.2, 0.01, (-3.1, 0, 0), 'X', M['engine'], 16)
for k in range(5):
    K.box((0.05, 0.3, 0.02), (4.4 - k * 0.06, 0, R), M['window'])

K.finalize('rocket', uv_density=2.0)
