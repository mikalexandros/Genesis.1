"""Deep-space probe (Cassini / Voyager lineage): high-gain dish, foil bus, RTG and magnetometer booms, main engine.
Regenerate: /tmp/claude-0/bpyenv/bin/python tools/blender/probe.py [--preview]"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import genesis_kit as K  # noqa: E402

K.reset()
M = K.palette()

# High-gain antenna faces back toward home (−X); bus behind it.
K.dish(1.25, 0.38, (0.35, 0, 0), 'X', M['hull'], 36, flip=True)
K.cone(0.08, 0.04, 0.3, (-0.25, 0, 0), 'X', M['grey'], 12)
K.strut((0.35, 0, 0), (-0.1, 0, 0), 0.03, M['dark'])
K.cyl(0.55, 0.45, (0.65, 0, 0), 'X', M['gold'], 10)
K.cyl(0.57, 0.06, (0.43, 0, 0), 'X', M['hull2'], 10)
K.cyl(0.38, 0.9, (1.3, 0, 0), 'X', M['gold'], 16)
K.cyl(0.4, 0.08, (1.75, 0, 0), 'X', M['hull2'], 16)
K.lathe([(1.79, 0.1), (1.95, 0.16), (2.2, 0.3)], mat=M['dark'], seg=16)
# RTG boom and finned generator.
for a in (math.radians(100), math.radians(230)):
    y, z = math.cos(a), math.sin(a)
    K.strut((0.9, 0.4 * y, 0.4 * z), (0.9, 1.6 * y, 1.6 * z), 0.03, M['dark'])
    K.cyl(0.11, 0.45, (0.9, 1.75 * y, 1.75 * z), 'X', M['dark'], 8)
    for k in range(4):
        b = k * math.pi / 2 + math.pi / 4
        K.box((0.45, 0.02, 0.28), (0.9, 1.75 * y + 0.1 * math.cos(b), 1.75 * z + 0.1 * math.sin(b)), M['grey'],
              rot=(b, 0, 0))
# Magnetometer boom (long, thin) and science platform.
K.strut((0.8, 0, 0.5), (0.8, 0, 3.0), 0.018, M['grey'], 5)
K.box((0.2, 0.2, 0.08), (0.8, 0, 3.0), M['gold'])
K.box((0.35, 0.3, 0.3), (1.2, -0.55, 0.0), M['grey'], bevel=0.02)
K.cyl(0.06, 0.2, (1.2, -0.75, 0.0), 'Y', M['dark'], 10)
K.light((1.0, 0.4, 0.3), M['strobe'], 0.025)

K.finalize('probe', uv_density=4.0)
