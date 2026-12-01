"""Landing pad: sintered pad with markings, rim lights, a small control mast and a parked lander.
+Z up in Blender (+Y in the glTF).
Regenerate: /tmp/claude-0/bpyenv/bin/python tools/blender/landing_pad.py [--preview]"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import genesis_kit as K  # noqa: E402

K.reset()
M = K.palette()
pad_mat = K.material('pad_surface', (1.0, 1.0, 1.0), 0.0, 0.85, K._image('pad', K.tex_pad()))

pad = K.cyl(1.0, 0.05, (0, 0, 0.025), 'Z', pad_mat, 48)
pad['group'] = 'pad'
K.lathe([(0.0, 1.06), (0.05, 1.0)], mat=M['grey'], seg=48, axis='Z')
for k in range(12):
    a = k * math.pi / 6
    K.light((1.03 * math.cos(a), 1.03 * math.sin(a), 0.06), M['nav_red'] if k % 2 else M['strobe'], 0.025)
# Control mast with beacon, fuel tanks.
K.cyl(0.035, 0.6, (1.25, 0.25, 0.3), 'Z', M['grey'], 8)
K.light((1.25, 0.25, 0.62), M['nav_red'], 0.04)
for k in range(2):
    K.cyl(0.11, 0.35, (1.2, -0.25 - k * 0.26, 0.11), 'Y', M['hull'], 16)
# Lander on the pad (off-centre so the markings read).
K.cyl(0.18, 0.16, (-0.25, 0.1, 0.24), 'Z', M['gold'], 8)
K.lathe([(0.32, 0.15), (0.45, 0.13), (0.55, 0.0001)], (-0.25, 0.1, 0), mat=M['hull'], seg=16, axis='Z')
for k in range(4):
    a = k * math.pi / 2 + math.pi / 4
    K.strut((-0.25 + 0.15 * math.cos(a), 0.1 + 0.15 * math.sin(a), 0.22),
            (-0.25 + 0.32 * math.cos(a), 0.1 + 0.32 * math.sin(a), 0.06), 0.012, M['grey'])

K.finalize('landing-pad', uv_density=3.0, planar_uv={'pad': K.set_uv_planar_xy})
