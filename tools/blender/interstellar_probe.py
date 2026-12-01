"""Interstellar probe (Daedalus lineage): erosion shield, payload bay, spherical propellant tanks, pulse-drive bell.
Regenerate: /tmp/claude-0/bpyenv/bin/python tools/blender/interstellar_probe.py [--preview]"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import genesis_kit as K  # noqa: E402

K.reset()
M = K.palette()

# Erosion shield at the nose and payload bay.
K.lathe([(4.2, 0.0001), (4.15, 0.6), (4.05, 0.95), (4.0, 1.0)], mat=M['grey'], seg=32, cap_end=True)
K.cyl(0.5, 1.2, (3.3, 0, 0), 'X', M['gold'], 12)
K.cyl(0.55, 0.08, (2.7, 0, 0), 'X', M['hull'], 12)
for k in range(3):
    a = k * 2 * math.pi / 3
    K.cyl(0.12, 0.6, (3.3, 0.62 * math.cos(a), 0.62 * math.sin(a)), 'X', M['hull2'], 10)
# Spine and the tank stack (two stages).
K.cyl(0.18, 5.6, (0.2, 0, 0), 'X', M['dark'], 12)
for x, r, n in ((1.5, 0.75, 4), (-0.6, 0.95, 4)):
    for k in range(n):
        a = k * 2 * math.pi / n + math.pi / 4
        K.sphere(r, (x, (r + 0.2) * math.cos(a), (r + 0.2) * math.sin(a)), M['hull'], 20, 10)
        K.strut((x, 0, 0), (x, (r + 0.2) * math.cos(a), (r + 0.2) * math.sin(a)), 0.05, M['dark'])
    K.cyl(r * 0.6, 0.15, (x, 0, 0), 'X', M['gold'], 16)
# Reaction chamber: a wide magnetic-nozzle bell with coil hoops, open aft.
K.lathe([(-2.0, 0.5), (-2.4, 1.1), (-3.0, 1.7), (-3.8, 2.1)], mat=M['grey'], seg=32)
for x, r in ((-2.4, 1.12), (-3.0, 1.72), (-3.6, 2.03)):
    K.torus(r, 0.06, (x, 0, 0), 'X', M['gold'], 32, 6)
K.sphere(0.35, (-2.4, 0, 0), M['engine'], 16, 8)
K.light((4.22, 0, 0), M['strobe'], 0.06)

K.finalize('interstellar-probe', uv_density=2.5)
