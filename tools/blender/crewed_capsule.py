"""Crewed capsule with service module (Orion lineage): conical capsule, docking ring, X-wing solar arrays, main engine.
Regenerate: /tmp/claude-0/bpyenv/bin/python tools/blender/crewed_capsule.py [--preview]"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import genesis_kit as K  # noqa: E402

K.reset()
M = K.palette()

# Capsule (nose +X): heat shield aft, conical body, docking tunnel.
K.lathe([(0.0, 0.92), (0.05, 1.0), (0.12, 1.0), (0.95, 0.42), (1.05, 0.36)], mat=M['hull'], seg=32)
K.lathe([(-0.06, 0.0), (-0.06, 0.85), (0.0, 0.92)], mat=M['dark'], seg=32)
K.cyl(0.3, 0.22, (1.15, 0, 0), 'X', M['grey'], 24)
K.cyl(0.34, 0.05, (1.27, 0, 0), 'X', M['hull2'], 24)
for a in (0.4, 2.2):
    K.box((0.12, 0.04, 0.1), (0.55, 0.72 * math.cos(a), 0.72 * math.sin(a)), M['window'],
          rot=(a - math.pi / 2, math.radians(-38), 0))
# Service module.
K.cyl(0.95, 0.12, (-0.12, 0, 0), 'X', M['grey'], 32)
K.cyl(0.9, 1.1, (-0.75, 0, 0), 'X', M['hull2'], 32, bevel=0.02)
K.cyl(0.92, 0.2, (-0.55, 0, 0), 'X', M['gold'], 32)
K.lathe([(-1.3, 0.85), (-1.42, 0.5), (-1.45, 0.25)], mat=M['grey'], seg=24)
K.lathe([(-1.45, 0.16), (-1.65, 0.22), (-2.05, 0.42)], mat=M['dark'], seg=24)
K.cyl(0.36, 0.02, (-2.04, 0, 0), 'X', M['engine'], 20)
# RCS quads and X-wing arrays.
for k in range(4):
    a = k * math.pi / 2 + math.pi / 4
    y, z = math.cos(a), math.sin(a)
    K.box((0.12, 0.12, 0.12), (-0.3, 0.94 * y, 0.94 * z), M['dark'])
    K.solar_wing((-0.9, 0.9 * y, 0.9 * z), (0, y, z), 2.3, 0.62, M['solar'], M['dark'], 3, normal=(1, 0, 0))
K.light((1.3, 0.25, 0), M['nav_green'], 0.03)
K.light((1.3, -0.25, 0), M['nav_red'], 0.03)

K.finalize('crewed-capsule', uv_density=3.0)
