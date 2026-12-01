"""Space station: module spine with a turning habitat ring, cross truss with eight solar wings and radiators.
Regenerate: /tmp/claude-0/bpyenv/bin/python tools/blender/space_station.py [--preview]"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import genesis_kit as K  # noqa: E402

K.reset()
M = K.palette()

# Pressurised spine along X (forward = +X).
K.cyl(0.5, 1.7, (1.25, 0, 0), 'X', M['hull'], 24, bevel=0.03)
K.cyl(0.53, 0.18, (0.65, 0, 0), 'X', M['gold'], 24)
K.cyl(0.53, 0.18, (1.85, 0, 0), 'X', M['gold'], 24)
K.lathe([(2.1, 0.5), (2.35, 0.42), (2.45, 0.22), (2.75, 0.2)], mat=M['hull2'], seg=24, cap_end=True)
K.sphere(0.62, (0, 0, 0), M['hull2'], 24, 12)
for ax, loc in (('Z', (0, 0, 0.7)), ('Z', (0, 0, -0.7)), ('Y', (0, 0.7, 0))):
    K.cyl(0.24, 0.5, loc, ax, M['grey'], 16)
K.cyl(0.46, 1.5, (-1.35, 0, 0), 'X', M['hull'], 24, bevel=0.03)
K.cyl(0.49, 0.14, (-0.75, 0, 0), 'X', M['gold'], 24)
K.cyl(0.56, 1.0, (-2.75, 0, 0), 'X', M['grey'], 24, bevel=0.03)
K.cyl(0.58, 0.3, (-2.75, 0, 0), 'X', M['gold'], 24)
K.cone(0.42, 0.22, 0.4, (-3.45, 0, 0), 'X', M['dark'], 20)
# Docked crew capsule on the forward port.
K.cone(0.45, 0.16, 0.55, (3.1, 0, 0), 'X', M['hull'], 24)
K.cyl(0.45, 0.35, (2.66, 0, 0), 'X', M['grey'], 24)
# Window rows on the forward module.
for i in range(6):
    K.box((0.12, 0.04, 0.06), (0.75 + i * 0.22, -0.49, 0.18), M['window'])
    K.box((0.12, 0.04, 0.06), (0.75 + i * 0.22, 0.49, 0.18), M['window'])

# Habitat ring on four spokes (turns for gravity).
RX = 0.95
K.torus(2.3, 0.26, (RX, 0, 0), "X", M["hull"], 48, 12, group='spin')
K.torus(2.56, 0.035, (RX, 0, 0), 'X', M['window'], 64, 4, group='spin')
K.cyl(0.62, 0.45, (RX, 0, 0), 'X', M['grey'], 24, group='spin')
for i in range(4):
    import math
    a = i * math.pi / 2 + math.pi / 4
    y, z = math.cos(a), math.sin(a)
    K.strut((RX, 0.55 * y, 0.55 * z), (RX, 2.1 * y, 2.1 * z), 0.07, M['hull2'], 8, group='spin')

# Cross truss along Y through the aft lab module.
TX = -1.35
K.truss((TX, -5.6, 0), (TX, 5.6, 0), 0.34, M["dark"], 11)
for y in (-0.75, 0.75):
    K.box((0.5, 0.5, 0.5), (TX, y, 0), M['gold'], bevel=0.02)
# Solar wings: two pairs on each outboard end, cells facing +Z.
for ys in (-1, 1):
    for y in (3.55, 5.1):
        for xs in (-1, 1):
            K.solar_wing((TX + xs * 0.2, ys * y, 0), (xs, 0, 0), 3.0, 1.15, M['solar'], M['dark'], 4)
        K.box((0.45, 0.35, 0.35), (TX, ys * y, 0), M['grey'])
# Radiators hanging below the truss.
for y in (-2.1, 2.1):
    K.box((1.3, 0.04, 1.7), (TX, y, -1.15), M['radiator'])
    K.strut((TX, y, -0.15), (TX, y, -0.3), 0.05, M['dark'])
# Antenna dish on the node, nav lights at the truss tips, strobes front and aft.
K.dish(0.38, 0.12, (0.0, -0.9, 0.95), 'Z', M['hull'])
K.strut((0.0, -0.9, 0.95), (0.0, -0.5, 0.6), 0.03, M['dark'])
K.light((TX, -5.7, 0), M['nav_red'], 0.09)
K.light((TX, 5.7, 0), M['nav_green'], 0.09)
K.light((3.4, 0, 0), M['strobe'], 0.07)
K.light((-3.7, 0, 0.0), M['strobe'], 0.07)

K.finalize('space-station', ao=True, ao_size=192, jpeg=66)  # keeps the file under its 300 KB budget
