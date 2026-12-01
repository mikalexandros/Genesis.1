"""Surface habitat dome: ribbed glass dome on a plated base, window band, airlock tunnels, regolith berm.
+Z up in Blender (+Y in the glTF); the base sits at the bottom of the bounding box.
Regenerate: /tmp/claude-0/bpyenv/bin/python tools/blender/habitat_dome.py [--preview]"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import genesis_kit as K  # noqa: E402

K.reset()
M = K.palette()

K.cyl(1.0, 0.32, (0, 0, 0.16), 'Z', M['hull'], 40, bevel=0.02)
K.cyl(1.005, 0.05, (0, 0, 0.2), 'Z', M['window'], 40, cap=False)
K.hemisphere(0.96, (0, 0, 0.32), M['glass'], 40, 12)
# Ribs: meridians and two latitude hoops.
for k in range(10):
    a = k * math.pi / 5
    prof = [(0.96 * math.cos(t) * math.cos(a), 0.96 * math.cos(t) * math.sin(a), 0.32 + 0.96 * math.sin(t))
            for t in [i * (math.pi / 2) / 8 for i in range(9)]]
    for p, q in zip(prof, prof[1:]):
        K.strut(p, q, 0.018, M['hull2'], 4)
for h in (0.35, 0.7):
    z = 0.96 * math.sin(h)
    K.torus(0.96 * math.cos(h), 0.016, (0, 0, 0.32 + z), 'Z', M['hull2'], 40, 4)
K.cyl(0.12, 0.08, (0, 0, 1.3), 'Z', M['hull2'], 12)
K.light((0, 0, 1.36), M['nav_red'], 0.035)
# Airlock tunnels (to the neighbours) and the berm.
for a in (0, math.pi * 0.66, math.pi * 1.33):
    x, y = math.cos(a), math.sin(a)
    K.cyl(0.18, 0.5, (1.1 * x, 1.1 * y, 0.16), 'X', M['hull2'], 16).rotation_euler = (0, math.pi / 2, a)
    K.cyl(0.21, 0.06, (1.33 * x, 1.33 * y, 0.16), 'X', M['grey'], 16).rotation_euler = (0, math.pi / 2, a)
K.lathe([(0.0, 1.3), (0.06, 1.15), (0.12, 1.02)], mat=M['grey'], seg=40, axis='Z')

K.finalize('habitat-dome', uv_density=3.0, ao=True)
