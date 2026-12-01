"""Communications / Earth-observation satellite: gold-foil bus, two three-panel solar wings, dish and antennas.
Regenerate: /tmp/claude-0/bpyenv/bin/python tools/blender/satellite.py [--preview]"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import genesis_kit as K  # noqa: E402

K.reset()
M = K.palette()

K.box((1.0, 0.9, 0.9), (0, 0, 0), M['gold'], bevel=0.03)
K.box((1.04, 0.94, 0.06), (0, 0, 0.47), M['hull'])
K.box((1.04, 0.94, 0.06), (0, 0, -0.47), M['radiator'])
K.box((0.06, 0.94, 0.9), (0.53, 0, 0), M['hull'])
# Main dish (earth-facing, −Z) and feed.
K.dish(0.42, 0.14, (0.25, 0, -0.52), 'Z', M['hull'], 24, flip=True)
K.strut((0.25, 0, -0.52), (0.25, 0, -0.85), 0.02, M['dark'])
K.cone(0.05, 0.02, 0.08, (0.25, 0, -0.88), 'Z', M['gold'], 10)
K.dish(0.22, 0.07, (0.75, 0.2, 0.15), 'X', M['hull2'], 18)
K.strut((0.53, 0.2, 0.15), (0.75, 0.2, 0.15), 0.025, M['dark'])
# Horn antennas and star trackers.
for y in (-0.25, 0.25):
    K.cone(0.03, 0.09, 0.18, (-0.15, y, -0.56), 'Z', M['grey'], 12)
K.cyl(0.06, 0.16, (-0.35, 0.2, 0.55), 'Z', M['dark'], 12)
K.cyl(0.06, 0.16, (-0.35, -0.2, 0.55), 'Z', M['dark'], 12)
# Solar wings on yokes along ±Y.
for s in (-1, 1):
    K.strut((0, s * 0.45, 0), (0, s * 0.85, 0), 0.03, M['dark'])
    K.cyl(0.07, 0.08, (0, s * 0.5, 0), 'Y', M['grey'], 12)
    K.solar_wing((0, s * 0.85, 0), (0, s, 0), 2.7, 0.95, M['solar'], M['dark'], 3, normal=(1, 0, 0))
K.light((-0.52, 0.0, 0.3), M['strobe'], 0.03)

K.finalize('satellite', uv_density=4.0)
