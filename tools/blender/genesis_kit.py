"""
GENESIS asset kit for headless Blender (bpy 5.3 as a Python module).

Every asset script in tools/blender/ builds its model from these helpers so all assets share one art direction:
clean near-future hard sci-fi — white / grey hull panels, gold foil, dark solar arrays, dark metal trusses, small
emissive lights. Textures are generated procedurally with numpy (tileable, seeded → reproducible), packed into the
.glb as JPEG. Geometry is authored in Blender's Z-up frame with +X forward; the glTF exporter turns it into +Y up.

Contract (src/render/assets/registry.ts): origin at the bounding-box centre, longest side 1 unit, PBR
metallic-roughness materials. Material NAMES carry render hints the game's model shader honours:
  window*  night-side interior glow     nav_red / nav_green / strobe*   blinking navigation lights
  engine*  engine glow                  glass*                           glossy dome glass
Objects whose group is 'spin' are exported as a separate node named spin* (turns about its local X axis in game).

Usage from an asset script:
    import genesis_kit as K
    K.reset(); ...build...; K.finalize('space-station')        # writes public/models/space-station.glb
Run:  /tmp/claude-0/bpyenv/bin/python tools/blender/<asset>.py [--preview]
      (--preview also renders test-output/blender/<asset>.png with Cycles)
"""
import math
import os
import sys

import bpy  # noqa: I001  (bpy first: it registers bmesh / mathutils)
import bmesh
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT_DIR = os.path.join(ROOT, 'public', 'models')
PREVIEW_DIR = os.path.join(ROOT, 'test-output', 'blender')
TEX = 256

# ----------------------------------------------------------------------------------------------- scene


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _MATS.clear()
    _IMGS.clear()


# ----------------------------------------------------------------------------------------------- textures (numpy)

_IMGS = {}


def _periodic_noise(size, scale, seed):
    """Tileable band-limited noise in 0..1 (FFT-filtered white noise is periodic by construction)."""
    rng = np.random.default_rng(seed)
    w = rng.standard_normal((size, size))
    f = np.fft.fftfreq(size)
    fx, fy = np.meshgrid(f, f)
    r = np.sqrt(fx * fx + fy * fy) * size
    filt = np.exp(-((r - scale) ** 2) / (2 * (scale * 0.5) ** 2))
    n = np.real(np.fft.ifft2(np.fft.fft2(w) * filt))
    n = (n - n.min()) / max(n.max() - n.min(), 1e-9)
    return n


def _image(name, rgb):
    """rgb: HxWx3 float 0..1 (sRGB-encoded colour values). Packed into the .blend → embedded in the .glb."""
    if name in _IMGS:
        return _IMGS[name]
    h, w, _ = rgb.shape
    img = bpy.data.images.new(name, w, h, alpha=False)
    px = np.ones((h, w, 4), dtype=np.float32)
    px[:, :, :3] = np.clip(rgb, 0, 1)
    img.pixels.foreach_set(px.ravel())
    img.pack()
    _IMGS[name] = img
    return img


def tex_panels(seed=1, size=TEX):
    """Greyscale hull plating: recursively split plates, dark seams with a light lip, rivets, a few vents."""
    rng = np.random.default_rng(seed)
    v = np.ones((size, size), dtype=np.float32)
    rects = []

    def split(x0, y0, x1, y1, depth):
        w, h = x1 - x0, y1 - y0
        if depth > 4 or (w < 56 and h < 56) or (depth > 1 and rng.random() < 0.18):
            rects.append((x0, y0, x1, y1))
            return
        if w >= h:
            c = int(x0 + w * rng.choice([0.25, 0.5, 0.5, 0.75]))
            split(x0, y0, c, y1, depth + 1)
            split(c, y0, x1, y1, depth + 1)
        else:
            c = int(y0 + h * rng.choice([0.25, 0.5, 0.5, 0.75]))
            split(x0, y0, x1, c, depth + 1)
            split(x0, c, x1, y1, depth + 1)

    split(0, 0, size, size, 0)
    for (x0, y0, x1, y1) in rects:
        v[y0:y1, x0:x1] = 1.0 + rng.normal(0, 0.035)
        # Seams: dark line on the low edges, a light lip next to it (reads as a bevel).
        v[y0, x0:x1] = 0.55
        v[y0:y1, x0] = 0.55
        if y0 + 1 < y1:
            v[y0 + 1, x0 + 1:x1] *= 1.06
        if x0 + 1 < x1:
            v[y0 + 1:y1, x0 + 1] *= 1.06
        w, h = x1 - x0, y1 - y0
        r = rng.random()
        if r < 0.22 and w > 20 and h > 20:
            # Rivet rows along the plate edges.
            for x in range(x0 + 4, x1 - 2, 6):
                v[y0 + 3, x] *= 0.78
                v[y1 - 3, x] *= 0.78
        elif r < 0.34 and w > 28 and h > 20:
            # A louvred vent.
            cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
            vw, vh = min(w // 3, 18), min(h // 3, 12)
            v[cy - vh:cy + vh, cx - vw:cx + vw] *= 0.82
            for y in range(cy - vh + 2, cy + vh, 3):
                v[y, cx - vw + 1:cx + vw - 1] *= 0.7
        elif r < 0.42 and w > 16 and h > 16:
            # Access hatch: an inset outline.
            v[y0 + 4:y1 - 4, x0 + 4] *= 0.8
            v[y0 + 4:y1 - 4, x1 - 5] *= 0.8
            v[y0 + 4, x0 + 4:x1 - 4] *= 0.8
            v[y1 - 5, x0 + 4:x1 - 4] *= 0.8
    grime = _periodic_noise(size, 6, seed + 7)
    v *= 0.94 + 0.08 * grime
    return v


def tex_solar(size=TEX):
    """Monocrystalline cells: deep blue, silver gaps, two busbars per cell, chamfered corners showing the backing."""
    cells = 8
    c = size // cells
    rgb = np.zeros((size, size, 3), dtype=np.float32)
    yy, xx = np.mgrid[0:size, 0:size]
    lx, ly = xx % c, yy % c
    base = np.array([0.035, 0.06, 0.16])
    shade = 0.85 + 0.3 * (ly / c)
    rgb[:] = base * shade[..., None]
    bus = ((np.abs(lx - c * 0.33) < 0.6) | (np.abs(lx - c * 0.67) < 0.6))
    rgb[bus] = [0.32, 0.34, 0.38]
    fingers = (ly % 4 == 0)
    rgb[fingers & ~bus] *= 1.35
    corner = (np.minimum(lx, c - 1 - lx) + np.minimum(ly, c - 1 - ly)) < 4
    rgb[corner] = [0.45, 0.46, 0.5]
    gap = (lx == 0) | (ly == 0)
    rgb[gap] = [0.3, 0.31, 0.34]
    return rgb


def tex_foil(size=TEX, seed=3):
    """Crumpled gold multilayer insulation."""
    n1 = _periodic_noise(size, 5, seed)
    n2 = _periodic_noise(size, 14, seed + 1)
    crease = np.abs(np.sin(n1 * 20.0)) ** 0.6 * 0.55 + np.abs(np.sin(n2 * 31.0)) ** 2 * 0.25
    lum = 0.55 + 0.55 * crease
    gold = np.array([1.0, 0.74, 0.30])
    rgb = np.clip(lum[..., None] * gold, 0, 1)
    return rgb


def tex_radiator(size=TEX):
    yy, xx = np.mgrid[0:size, 0:size]
    v = np.full((size, size), 0.93, dtype=np.float32)
    v[(xx % 16) < 2] = 0.72
    v[(xx % 16) == 2] = 1.0
    v[(yy % 128) < 2] = 0.65
    return np.repeat(v[..., None], 3, axis=2)


def tex_pad(size=TEX, seed=5):
    """Landing pad: sintered regolith with a white ring, hazard chevrons on the rim and a centre target."""
    yy, xx = np.mgrid[0:size, 0:size]
    u = (xx + 0.5) / size * 2 - 1
    v = (yy + 0.5) / size * 2 - 1
    r = np.sqrt(u * u + v * v)
    n = _periodic_noise(size, 18, seed)
    g = 0.32 + 0.1 * n
    rgb = np.repeat(g[..., None], 3, axis=2) * np.array([1.0, 0.97, 0.92])
    ring = np.abs(r - 0.62) < 0.035
    rgb[ring] = [0.92, 0.92, 0.9]
    inner = np.abs(r - 0.22) < 0.025
    rgb[inner] = [0.92, 0.92, 0.9]
    ang = np.arctan2(v, u)
    chev = (r > 0.82) & (r < 0.95) & (np.sin(ang * 24 + r * 30) > 0.0)
    rgb[chev] = [0.95, 0.62, 0.08]
    rim = (r > 0.82) & (r < 0.95) & ~chev
    rgb[rim] = [0.12, 0.12, 0.13]
    # Centre cross.
    cross = ((np.abs(u) < 0.025) | (np.abs(v) < 0.025)) & (r < 0.16)
    rgb[cross] = [0.95, 0.95, 0.95]
    return rgb


def tex_alien(size=TEX, seed=11):
    """Derelict alien hull: dark, oily, with faint glyph grooves."""
    n1 = _periodic_noise(size, 4, seed)
    n2 = _periodic_noise(size, 22, seed + 2)
    cells = np.abs(np.sin(n1 * 18.0))
    groove = (cells < 0.08).astype(np.float32)
    lum = 0.16 + 0.12 * n2 - 0.08 * groove
    rgb = lum[..., None] * np.array([0.75, 0.82, 0.95])
    return rgb


def gray(v):
    return np.repeat(v[..., None], 3, axis=2)


# ----------------------------------------------------------------------------------------------- materials

_MATS = {}


def _principled(name):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    p = nt.nodes.get('Principled BSDF')
    return m, nt, p


def material(name, color=(0.8, 0.8, 0.8), metal=0.0, rough=0.5, image=None, emit=None, emit_strength=1.0, alpha=1.0):
    """A glTF-friendly Principled material. `image` (bpy image) is multiplied by `color` (→ baseColorFactor)."""
    if name in _MATS:
        return _MATS[name]
    m, nt, p = _principled(name)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    col = (*color, 1.0)
    if image is not None:
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = image
        uv = nt.nodes.new('ShaderNodeUVMap')
        nt.links.new(uv.outputs['UV'], t.inputs['Vector'])
        if tuple(color) != (1.0, 1.0, 1.0):
            mix = nt.nodes.new('ShaderNodeMix')
            mix.data_type = 'RGBA'
            mix.blend_type = 'MULTIPLY'
            mix.inputs['Factor'].default_value = 1.0
            nt.links.new(t.outputs['Color'], mix.inputs[6])
            mix.inputs[7].default_value = col
            nt.links.new(mix.outputs[2], p.inputs['Base Color'])
        else:
            nt.links.new(t.outputs['Color'], p.inputs['Base Color'])
    else:
        p.inputs['Base Color'].default_value = col
    if emit is not None:
        p.inputs['Emission Color'].default_value = (*emit, 1.0)
        p.inputs['Emission Strength'].default_value = emit_strength
    if alpha < 1.0:
        p.inputs['Alpha'].default_value = alpha
    _MATS[name] = m
    return m


def palette():
    """The shared GENESIS materials."""
    panels = _image('panels', gray(tex_panels(1)))
    return {
        'hull': material('hull_white', (0.86, 0.87, 0.88), 0.0, 0.42, panels),
        'hull2': material('hull_light', (0.74, 0.75, 0.77), 0.05, 0.48, panels),
        'grey': material('hull_grey', (0.36, 0.37, 0.4), 0.35, 0.45, panels),
        'dark': material('metal_dark', (0.1, 0.1, 0.11), 0.8, 0.38, panels),
        'gold': material('gold_foil', (1.0, 1.0, 1.0), 0.55, 0.36, _image('foil', tex_foil())),
        'solar': material('solar_cells', (1.0, 1.0, 1.0), 0.25, 0.2, _image('solar', tex_solar())),
        'radiator': material('radiator', (1.0, 1.0, 1.0), 0.0, 0.55, _image('radiator', tex_radiator())),
        'window': material('window_warm', (0.06, 0.05, 0.04), 0.0, 0.15, None, (1.0, 0.72, 0.42), 3.0),
        'nav_red': material('nav_red', (0.3, 0.02, 0.02), 0.0, 0.3, None, (1.0, 0.08, 0.05), 6.0),
        'nav_green': material('nav_green', (0.02, 0.3, 0.05), 0.0, 0.3, None, (0.1, 1.0, 0.25), 6.0),
        'strobe': material('strobe_white', (0.8, 0.8, 0.8), 0.0, 0.3, None, (1.0, 1.0, 1.0), 8.0),
        'engine': material('engine_glow', (0.2, 0.3, 0.5), 0.0, 0.3, None, (0.45, 0.7, 1.0), 6.0),
        'glass': material('glass_dome', (0.05, 0.07, 0.09), 0.0, 0.06),
        'orange': material('hull_orange', (0.85, 0.42, 0.12), 0.0, 0.5, panels),
    }


# ----------------------------------------------------------------------------------------------- geometry

AXES = {'X': (0.0, math.pi / 2, 0.0), 'Y': (-math.pi / 2, 0.0, 0.0), 'Z': (0.0, 0.0, 0.0)}


def _finish(obj, mat, group, bevel=0.0, smooth=True):
    if mat is not None:
        obj.data.materials.append(mat)
    obj['group'] = group
    if bevel > 0:
        mod = obj.modifiers.new('bevel', 'BEVEL')
        mod.width = bevel
        mod.segments = 1
        mod.limit_method = 'ANGLE'
        mod.angle_limit = math.radians(40)
        mod.harden_normals = False
    if smooth:
        obj.data.shade_smooth()
        obj.data.set_sharp_from_angle(angle=math.radians(38))
    return obj


def box(size, loc=(0, 0, 0), mat=None, rot=(0, 0, 0), group='main', bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return _finish(o, mat, group, bevel)


def cyl(r, length, loc=(0, 0, 0), axis='X', mat=None, verts=24, group='main', bevel=0.0, cap=True):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=length, location=loc, rotation=AXES[axis],
                                        end_fill_type='NGON' if cap else 'NOTHING')
    return _finish(bpy.context.active_object, mat, group, bevel)


def cone(r1, r2, length, loc=(0, 0, 0), axis='X', mat=None, verts=24, group='main', cap=True):
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r1, radius2=r2, depth=length, location=loc,
                                    rotation=AXES[axis], end_fill_type='NGON' if cap else 'NOTHING')
    return _finish(bpy.context.active_object, mat, group)


def sphere(r, loc=(0, 0, 0), mat=None, seg=24, rings=12, group='main', scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=rings, radius=r, location=loc)
    o = bpy.context.active_object
    o.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return _finish(o, mat, group)


def torus(R, r, loc=(0, 0, 0), axis='X', mat=None, major=48, minor=12, group='main'):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=major, minor_segments=minor,
                                     location=loc, rotation=AXES[axis])
    return _finish(bpy.context.active_object, mat, group)


def lathe(profile, loc=(0, 0, 0), axis='X', mat=None, seg=24, group='main', cap_start=False, cap_end=False, name='lathe'):
    """Solid of revolution. profile: [(along, radius), ...] in order along the axis."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = []
    for (a, r) in profile:
        ring = []
        for i in range(seg):
            t = 2 * math.pi * i / seg
            ring.append(bm.verts.new((a, r * math.cos(t), r * math.sin(t))))
        rings.append(ring)
    for k in range(len(rings) - 1):
        A, B = rings[k], rings[k + 1]
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((A[i], A[j], B[j], B[i]))
    if cap_start and profile[0][1] > 1e-6:
        bm.faces.new(list(reversed(rings[0])))
    if cap_end and profile[-1][1] > 1e-6:
        bm.faces.new(rings[-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    rot = {'X': Matrix.Identity(4), 'Y': Matrix.Rotation(math.pi / 2, 4, 'Z'), 'Z': Matrix.Rotation(-math.pi / 2, 4, 'Y')}[axis]
    o.matrix_world = Matrix.Translation(loc) @ rot
    return _finish(o, mat, group)


def dish(r, depth, loc=(0, 0, 0), axis='X', mat=None, seg=24, group='main', flip=False):
    """Parabolic antenna opening toward +axis (or −axis with flip)."""
    prof = []
    for i in range(7):
        t = i / 6
        a = depth * t * t * (-1 if flip else 1)
        prof.append((a, r * t))
    o = lathe(prof, loc, axis, mat, seg, group, name='dish')
    sol = o.modifiers.new('thick', 'SOLIDIFY')
    sol.thickness = r * 0.04
    return o


def strut(a, b, r, mat=None, verts=5, group='main'):
    """A thin cylinder from point a to point b."""
    a, b = Vector(a), Vector(b)
    d = b - a
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=d.length, location=(a + b) / 2)
    o = bpy.context.active_object
    o.rotation_mode = 'QUATERNION'
    o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d.normalized())
    return _finish(o, mat, group, smooth=False)


def truss(a, b, w, mat, bays=6, group='main', rod=None):
    """Square lattice truss from a to b (width w): four longerons plus diagonals."""
    a, b = Vector(a), Vector(b)
    d = (b - a)
    L = d.length
    fwd = d.normalized()
    side = fwd.cross(Vector((0, 0, 1)))
    if side.length < 1e-3:
        side = fwd.cross(Vector((0, 1, 0)))
    side.normalize()
    up = side.cross(fwd).normalized()
    rod = rod or w * 0.06
    corners = [side * w / 2 + up * w / 2, -side * w / 2 + up * w / 2, -side * w / 2 - up * w / 2, side * w / 2 - up * w / 2]
    out = []
    for c in corners:
        out.append(strut(a + c, b + c, rod, mat, group=group))
    for k in range(bays):
        p0 = a + fwd * (L * k / bays)
        p1 = a + fwd * (L * (k + 1) / bays)
        for i in range(4):
            c0, c1 = corners[i], corners[(i + 1) % 4]
            out.append(strut(p0 + c0, p1 + c1, rod * 0.7, mat, group=group))
            out.append(strut(p1 + c0, p1 + c1, rod * 0.7, mat, group=group))
    return out


def solar_wing(origin, direction, length, width, mat_cells, mat_frame, panels=4, normal=(0, 0, 1), group='main', gap=0.06):
    """A deployable array: `panels` cell blankets with thin frames along `direction`, facing `normal`."""
    o = Vector(origin)
    d = Vector(direction).normalized()
    n = Vector(normal).normalized()
    s = d.cross(n).normalized()
    step = length / panels
    t = width * 0.012
    objs = []
    for k in range(panels):
        c = o + d * (step * (k + 0.5))
        m = Matrix((s, d, n)).transposed().to_4x4()
        bpy.ops.mesh.primitive_cube_add(size=1)
        p = bpy.context.active_object
        p.scale = (width, step * (1 - gap), t)
        bpy.ops.object.transform_apply(scale=True)
        p.matrix_world = Matrix.Translation(c) @ m
        _finish(p, mat_cells, group, smooth=False)
        objs.append(p)
    # Spine (mast) along the wing.
    objs.append(strut(o, o + d * length, width * 0.025, mat_frame, group=group))
    return objs


def hemisphere(r, loc=(0, 0, 0), mat=None, seg=32, rings=10, group='main'):
    """Upper half sphere (+Z), open at the bottom."""
    prof = []
    for i in range(rings + 1):
        t = (math.pi / 2) * i / rings
        prof.append((r * math.sin(t), r * math.cos(t)))
    # lathe along Z: profile (along, radius)
    o = lathe(prof, loc, 'Z', mat, seg, group, name='hemi')
    return o


def light(loc, mat, r=0.01, group='main'):
    return sphere(r, loc, mat, 8, 4, group)


# ----------------------------------------------------------------------------------------------- finalize / export


def _apply_and_join():
    bpy.ops.object.select_all(action='DESELECT')
    groups = {}
    for o in list(bpy.context.scene.objects):
        if o.type != 'MESH':
            continue
        groups.setdefault(o.get('group', 'main'), []).append(o)
    joined = {}
    for g, objs in groups.items():
        for o in objs:
            bpy.context.view_layer.objects.active = o
            o.select_set(True)
            for mod in list(o.modifiers):
                bpy.ops.object.modifier_apply(modifier=mod.name)
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
            o.select_set(False)
        for o in objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        if len(objs) > 1:
            bpy.ops.object.join()
        j = bpy.context.active_object
        j.name = g
        j.data.name = g
        j.select_set(False)
        joined[g] = j
    return joined


def _bounds(objs):
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for v in o.data.vertices:
            p = o.matrix_world @ v.co
            lo = Vector((min(lo.x, p.x), min(lo.y, p.y), min(lo.z, p.z)))
            hi = Vector((max(hi.x, p.x), max(hi.y, p.y), max(hi.z, p.z)))
    return lo, hi


def _box_uv(obj, density):
    """Box-projected UVs in object space: `density` texture repeats per unit (after normalisation)."""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        for l in f.loops:
            p = l.vert.co
            if ax == 0:
                u, v = p.y, p.z
            elif ax == 1:
                u, v = p.x, p.z
            else:
                u, v = p.x, p.y
            l[uv].uv = (u * density, v * density)
    bm.to_mesh(me)
    bm.free()


def _gltf_output_group():
    """The node group the glTF exporter reads extra material outputs from (here: Occlusion)."""
    ng = bpy.data.node_groups.get('glTF Material Output')
    if ng is None:
        ng = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
        ng.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    return ng


def bake_ao(asset_id, objs, size=256, distance=0.14, samples=32):
    """Ambient occlusion baked with Cycles into one texture per asset (second UV set 'AO', smart-projected and packed
    over every part), wired into each material as the glTF occlusionTexture (texCoord 1). Distance is in model units (longest
    side 1). The game's model shader darkens fill / sky light with it and contact shadows a little of the sun."""
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    if scene.world is None:
        scene.world = bpy.data.worlds.new('bake')
    scene.world.light_settings.distance = distance
    img = bpy.data.images.new(f'{asset_id}_ao', size, size, alpha=False)
    img.colorspace_settings.name = 'Non-Color'
    # A unique, non-overlapping layout across all parts.
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        uv = o.data.uv_layers.new(name='AO')
        o.data.uv_layers.active = uv
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    # Smart projection keeps faces that meet at gentle angles in one island (few UV seams → few extra vertices).
    bpy.ops.uv.smart_project(angle_limit=math.radians(78), island_margin=0.012, area_weight=0.0, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT')
    # Bake target: an active, unconnected image node in every material.
    mats = {m for o in objs for m in o.data.materials if m is not None}
    group = _gltf_output_group()
    for m in mats:
        nt = m.node_tree
        t = nt.nodes.new('ShaderNodeTexImage')
        t.name = 'ao_bake'
        t.image = img
        uvn = nt.nodes.new('ShaderNodeUVMap')
        uvn.uv_map = 'AO'
        nt.links.new(uvn.outputs['UV'], t.inputs['Vector'])
        nt.nodes.active = t
    bpy.ops.object.bake(type='AO', margin=3, use_clear=True)
    # Export wiring: image → R → glTF Material Output.Occlusion.
    for m in mats:
        nt = m.node_tree
        t = nt.nodes['ao_bake']
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(t.outputs['Color'], sep.inputs['Color'])
        g = nt.nodes.new('ShaderNodeGroup')
        g.node_tree = group
        nt.links.new(sep.outputs['Red'], g.inputs['Occlusion'])
    # Pack the baked pixels so the exporter embeds them; the render UV set stays the first one.
    img.pack()
    for o in objs:
        o.data.uv_layers.active = o.data.uv_layers[0]
        o.data.uv_layers[0].active_render = True
    px = np.array(img.pixels[:]).reshape(size, size, 4)[..., 0]
    print(f'{asset_id}: AO baked {size}x{size}, mean {px.mean():.2f}, min {px.min():.2f}')
    return img


def finalize(asset_id, uv_density=3.0, planar_uv=None, ao=False, ao_size=256, jpeg=75):
    """Join per group, centre on the bounding box, scale the longest side to 1, UV, export GLB (+ optional preview)."""
    joined = _apply_and_join()
    objs = list(joined.values())
    lo, hi = _bounds(objs)
    centre = (lo + hi) / 2
    size = max(hi - lo)
    k = 1.0 / size
    for o in objs:
        o.data.transform(Matrix.Scale(k, 4) @ Matrix.Translation(-centre))
        o.data.update()
    for g, o in joined.items():
        if planar_uv and g in planar_uv:
            continue
        _box_uv(o, uv_density)
    if planar_uv:
        for g, fn in planar_uv.items():
            fn(joined[g])
    # Spinning parts: origin on their own axis (local X through their bounds centre) → glTF node translation.
    for g, o in joined.items():
        if g.startswith('spin'):
            l2, h2 = _bounds([o])
            c = (l2 + h2) / 2
            o.data.transform(Matrix.Translation(-c))
            o.location = c
    if ao:
        bake_ao(asset_id, objs, size=ao_size)
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs)
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, f'{asset_id}.glb')
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=False, export_apply=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_materials='EXPORT', export_image_format='JPEG',
        export_image_quality=jpeg, export_cameras=False, export_lights=False, export_animations=False,
        export_extras=False, export_tangents=False, export_vertex_color='NONE',
    )
    quantize_glb(path)
    kb = os.path.getsize(path) / 1024
    print(f'{asset_id}: {tris} tris, {kb:.1f} KB → {os.path.relpath(path, ROOT)}')
    if '--preview' in sys.argv:
        preview(asset_id, objs)
    return path


def quantize_glb(path):
    """KHR_mesh_quantization in place: positions → normalized int16, normals → normalized int8, UVs → normalized
    int16 (one KHR_texture_transform scale for the file). Roughly halves the vertex data; three's GLTFLoader reads it."""
    import json
    import struct
    raw = open(path, 'rb').read()
    jlen = struct.unpack('<I', raw[12:16])[0]
    js = json.loads(raw[20:20 + jlen])
    boff = 20 + jlen
    blen = struct.unpack('<I', raw[boff:boff + 4])[0]
    bin_in = raw[boff + 8:boff + 8 + blen]
    acc, views = js['accessors'], js['bufferViews']
    NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}

    def read(i):
        a = acc[i]
        v = views[a['bufferView']]
        n, c = a['count'], NCOMP[a['type']]
        dt = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}[a['componentType']]
        start = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        return np.frombuffer(bin_in, dtype=dt, count=n * c, offset=start).reshape(n, c)

    role = {}
    for m in js['meshes']:
        for p in m['primitives']:
            for k, i in p['attributes'].items():
                role[i] = k
    uv_max = 1.0
    for i, k in role.items():
        if k.startswith('TEXCOORD'):
            uv_max = max(uv_max, float(np.abs(read(i)).max()))
    F = float(2 ** math.ceil(math.log2(uv_max * 1.001)))
    out = bytearray()
    new_views = []

    def put(data, stride=None, target=None):
        while len(out) % 4:
            out.append(0)
        v = {'buffer': 0, 'byteOffset': len(out), 'byteLength': len(data)}
        if stride:
            v['byteStride'] = stride
        if target:
            v['target'] = target
        out.extend(data)
        new_views.append(v)
        return len(new_views) - 1

    done = set()
    for i, a in enumerate(acc):
        k = role.get(i)
        data = read(i)
        if k == 'POSITION' and np.abs(data).max() <= 1.0:
            q = np.zeros((len(data), 4), np.int16)
            q[:, :3] = np.round(data * 32767)
            a.update(componentType=5122, normalized=True, bufferView=put(q.tobytes(), 8, 34962),
                     min=[int(x) for x in q[:, :3].min(0)], max=[int(x) for x in q[:, :3].max(0)])
        elif k == 'NORMAL':
            q = np.zeros((len(data), 4), np.int8)
            q[:, :3] = np.round(np.clip(data, -1, 1) * 127)
            a.update(componentType=5120, normalized=True, bufferView=put(q.tobytes(), 4, 34962))
        elif k and k.startswith('TEXCOORD'):
            q = np.round(np.clip(data / F, -1, 1) * 32767).astype(np.int16)
            a.update(componentType=5122, normalized=True, bufferView=put(q.tobytes(), 4, 34962))
        else:
            v = views[a['bufferView']]
            start = v.get('byteOffset', 0) + a.get('byteOffset', 0)
            itemsize = data.dtype.itemsize * data.shape[1]
            a['bufferView'] = put(bin_in[start:start + a['count'] * itemsize], None, v.get('target'))
        a.pop('byteOffset', None)
        done.add(i)
    for img in js.get('images', []):
        v = views[img['bufferView']]
        s0 = v.get('byteOffset', 0)
        img['bufferView'] = put(bin_in[s0:s0 + v['byteLength']])
    js['bufferViews'] = new_views
    while len(out) % 4:
        out.append(0)
    js['buffers'] = [{'byteLength': len(out)}]
    for m in js.get('materials', []):
        infos = [m.get('pbrMetallicRoughness', {}).get('baseColorTexture'), m.get('pbrMetallicRoughness', {}).get('metallicRoughnessTexture'),
                 m.get('emissiveTexture'), m.get('normalTexture'), m.get('occlusionTexture')]
        for t in infos:
            if t is not None:
                t.setdefault('extensions', {})['KHR_texture_transform'] = {'scale': [F, F]}
    used = set(js.get('extensionsUsed', [])) | {'KHR_mesh_quantization', 'KHR_texture_transform'}
    js['extensionsUsed'] = sorted(used)
    js['extensionsRequired'] = sorted(set(js.get('extensionsRequired', [])) | {'KHR_mesh_quantization'})
    jb = json.dumps(js, separators=(',', ':')).encode()
    jb += b' ' * ((4 - len(jb) % 4) % 4)
    total = 12 + 8 + len(jb) + 8 + len(out)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(jb), 0x4E4F534A))
        f.write(jb)
        f.write(struct.pack('<II', len(out), 0x004E4942))
        f.write(bytes(out))


def set_uv_planar_xy(obj):
    """Top-down UV over the unit square (landing pad markings)."""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    uv = bm.loops.layers.uv.verify()
    lo, hi = _bounds([obj])
    sx, sy = max(hi.x - lo.x, 1e-6), max(hi.y - lo.y, 1e-6)
    for f in bm.faces:
        for l in f.loops:
            p = l.vert.co
            l[uv].uv = ((p.x - lo.x) / sx, (p.y - lo.y) / sy)
    bm.to_mesh(me)
    bm.free()


# ----------------------------------------------------------------------------------------------- preview


def preview(asset_id, objs, view=(1.0, -1.25, 0.6), res=(720, 540), dist=1.95):
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.samples = 48
    scn.cycles.use_denoising = True
    scn.render.resolution_x, scn.render.resolution_y = res
    scn.render.film_transparent = False
    world = bpy.data.worlds.new('w')
    scn.world = world
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.004, 0.005, 0.008, 1)
    bg.inputs['Strength'].default_value = 1.0
    # Sun (key) and a broad bluish fill from below (planet shine).
    sun = bpy.data.lights.new('sun', 'SUN')
    sun.energy = 4.5
    sun.angle = math.radians(1.0)
    so = bpy.data.objects.new('sun', sun)
    so.rotation_euler = (math.radians(50), math.radians(10), math.radians(-35))
    scn.collection.objects.link(so)
    fill = bpy.data.lights.new('fill', 'AREA')
    fill.energy = 60
    fill.size = 6
    fill.color = (0.45, 0.6, 1.0)
    fo = bpy.data.objects.new('fill', fill)
    fo.location = (0, 0, -3)
    scn.collection.objects.link(fo)
    cam = bpy.data.cameras.new('cam')
    cam.lens = 50
    co = bpy.data.objects.new('cam', cam)
    v = Vector(view).normalized() * dist * 1.0
    co.location = v
    co.rotation_euler = (-v).to_track_quat('-Z', 'Y').to_euler()
    scn.collection.objects.link(co)
    scn.camera = co
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    scn.render.filepath = os.path.join(PREVIEW_DIR, f'{asset_id}.png')
    bpy.ops.render.render(write_still=True)
    print('preview →', os.path.relpath(scn.render.filepath, ROOT))
