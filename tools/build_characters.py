#!/usr/bin/env python3
"""Prepara os personagens KayKit para o jogo.

Lê os modelos e as animações em glTF (.glb) do pacote em
assets/characters/KayKit_Adventurers_2.0_FREE e grava, em assets/characters/:

  personagens.bin   malhas de todos os personagens + animações já calculadas
  personagens.json  onde está cada coisa dentro do .bin
  personagens.png   as texturas dos personagens, uma embaixo da outra

As animações viram uma tabela de matrizes (uma linha por quadro, 30 por
segundo) que o shader lê direto, então o jogo não precisa calcular ossos.
Também cria a pose "Sentado" (a partir da Idle_A) e uma vara de pesca presa
na mão direita, que o jogo só mostra nos pescadores.

Uso (precisa de Python 3 com numpy e Pillow):
    python3 tools/build_characters.py
"""
import io
import json
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PACK = ROOT / 'assets/characters/KayKit_Adventurers_2.0_FREE'
OUT = ROOT / 'assets/characters'

MODELS = ['Barbarian', 'Knight', 'Mage', 'Ranger', 'Rogue', 'Rogue_Hooded']
# (nome no jogo, arquivo, animação de origem, se repete)
CLIPS = [
    ('Parado', 'General', 'Idle_A', True),
    ('Parado2', 'General', 'Idle_B', True),
    ('Andando', 'MovementBasic', 'Walking_A', True),
    ('Andando2', 'MovementBasic', 'Walking_B', True),
    ('Andando3', 'MovementBasic', 'Walking_C', True),
    ('Mexendo', 'General', 'Interact', True),
    ('Sentado', 'General', 'Idle_A', True),  # pernas dobradas por este script
    ('Jogando', 'General', 'Throw', True),  # pescador lançando a rede ou a linha
    ('Pegando', 'General', 'PickUp', True),  # puxando a rede, pegando coisas
    ('Usando', 'General', 'Use_Item', True),  # trabalhando na barraca
    ('Correndo', 'MovementBasic', 'Running_A', True),  # correndo da chuva
]
FPS = 30
# Os KayKit têm cerca de 2,25 unidades de altura (cabeça grande, pernas curtas);
# 0,78 deixa cada um com uns 1,75 m.
SCALE = 0.78
TEX_SIZE = 512

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


class GLB:
    def __init__(self, path):
        data = path.read_bytes()
        (jl,) = struct.unpack('<I', data[12:16])
        self.j = json.loads(data[20:20 + jl])
        off = 20 + jl
        (bl,) = struct.unpack('<I', data[off:off + 4])
        self.bin = data[off + 8:off + 8 + bl]
        self.nodes = self.j['nodes']
        self.parent = {}
        for i, n in enumerate(self.nodes):
            for c in n.get('children', []):
                self.parent[c] = i
        self.by_name = {n.get('name'): i for i, n in enumerate(self.nodes)}

    def acc(self, i):
        a = self.j['accessors'][i]
        bv = self.j['bufferViews'][a['bufferView']]
        dt = CT[a['componentType']]
        n = NC[a['type']]
        start = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        item = np.dtype(dt).itemsize * n
        stride = bv.get('byteStride') or item
        raw = np.frombuffer(self.bin, np.uint8, count=stride * (a['count'] - 1) + item, offset=start)
        rows = np.lib.stride_tricks.as_strided(raw, (a['count'], item), (stride, 1))
        out = np.ascontiguousarray(rows).view(dt).reshape(a['count'], n)
        if a.get('normalized'):
            out = out.astype(np.float32) / np.iinfo(dt).max
        return out

    def image(self, i):
        im = self.j['images'][i]
        bv = self.j['bufferViews'][im['bufferView']]
        o = bv.get('byteOffset', 0)
        return Image.open(io.BytesIO(self.bin[o:o + bv['byteLength']]))


def quat_to_mat(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def trs(t, r, s):
    m = np.eye(4)
    m[:3, :3] = quat_to_mat(r) * np.asarray(s)[None, :]
    m[:3, 3] = t
    return m


def node_rest(n):
    if 'matrix' in n:
        return np.array(n['matrix']).reshape(4, 4).T
    return trs(n.get('translation', [0, 0, 0]), n.get('rotation', [0, 0, 0, 1]), n.get('scale', [1, 1, 1]))


def sample(times, values, t, path):
    if t <= times[0]:
        return values[0]
    if t >= times[-1]:
        return values[-1]
    k = int(np.searchsorted(times, t) - 1)
    f = (t - times[k]) / (times[k + 1] - times[k])
    a, b = values[k], values[k + 1]
    if path == 'rotation':
        if np.dot(a, b) < 0:
            b = -b
        q = a * (1 - f) + b * f
        return q / np.linalg.norm(q)
    return a * (1 - f) + b * f


def globals_at(glb, anim, t):
    """Matriz global de cada nó no instante t da animação."""
    local = {}
    for i, n in enumerate(glb.nodes):
        local[i] = [n.get('translation', [0, 0, 0]), n.get('rotation', [0, 0, 0, 1]), n.get('scale', [1, 1, 1])]
    for ch in anim['channels']:
        s = anim['samplers'][ch['sampler']]
        node = ch['target']['node']
        path = ch['target']['path']
        val = sample(glb.acc(s['input'])[:, 0], glb.acc(s['output']), t, path)
        local[node][['translation', 'rotation', 'scale'].index(path)] = val
    out = {}

    def g(i):
        if i not in out:
            m = trs(*local[i]) if 'matrix' not in glb.nodes[i] else node_rest(glb.nodes[i])
            out[i] = g(glb.parent[i]) @ m if i in glb.parent else m
        return out[i]

    for i in range(len(glb.nodes)):
        g(i)
    return out


def rot_x(deg):
    a = math.radians(deg)
    m = np.eye(4)
    m[1, 1] = m[2, 2] = math.cos(a)
    m[1, 2] = -math.sin(a)
    m[2, 1] = math.sin(a)
    return m


def about(point, m):
    t = np.eye(4)
    t[:3, 3] = point
    ti = np.eye(4)
    ti[:3, 3] = -point
    return t @ m @ ti


def main():
    ref = GLB(PACK / 'Characters/gltf' / f'{MODELS[0]}.glb')
    sk = ref.j['skins'][0]
    joints = [ref.nodes[k]['name'] for k in sk['joints']]
    J = len(joints)
    ibm_ref = {joints[i]: m.reshape(4, 4).T for i, m in enumerate(ref.acc(sk['inverseBindMatrices']))}
    bind = {name: np.linalg.inv(m) for name, m in ibm_ref.items()}
    scale = SCALE
    S = np.diag([scale, scale, scale, 1.0])
    children = {}
    for i, name in enumerate(joints):
        children[name] = [ref.nodes[c]['name'] for c in ref.nodes[ref.by_name[name]].get('children', [])]

    def subtree(name):
        out = [name]
        for c in children.get(name, []):
            out += subtree(c)
        return out

    # ------------------------------------------------------------ animações
    files = {k: GLB(PACK / f'Animations/gltf/Rig_Medium/Rig_Medium_{k}.glb') for k in {c[1] for c in CLIPS}}
    frames = []
    clips = {}
    hand_dir_local = None
    for name, file, source, loop in CLIPS:
        glb = files[file]
        anim = next(a for a in glb.j['animations'] if a['name'] == source)
        dur = max(float(glb.acc(s['input']).max()) for s in anim['samplers'])
        n = max(1, round(dur * FPS))
        start = len(frames)
        feet = []
        for k in range(n):
            g = globals_at(glb, anim, k / FPS)
            G = {jn: g[glb.by_name[jn]] for jn in joints}
            if name == 'Sentado':
                # Coxas para a frente e canelas para baixo, quadril na altura do banco.
                for side in ('l', 'r'):
                    up = f'upperleg.{side}'
                    R = about(G[up][:3, 3], rot_x(-88))
                    for jn in subtree(up):
                        G[jn] = R @ G[jn]
                    low = f'lowerleg.{side}'
                    R = about(G[low][:3, 3], rot_x(85))
                    for jn in subtree(low):
                        G[jn] = R @ G[jn]
                # Desce o corpo até os pés voltarem ao chão do barco.
                drop = np.eye(4)
                drop[1, 3] = bind['foot.l'][1, 3] - min(G['foot.l'][1, 3], G['foot.r'][1, 3])
                for jn in joints:
                    G[jn] = drop @ G[jn]
            if hand_dir_local is None:
                # Vara de pesca: para a frente e para cima, saindo da mão direita.
                want = np.array([0.0, 0.85, 1.0])
                want /= np.linalg.norm(want)
                hand_dir_local = np.linalg.inv(G['handslot.r'][:3, :3]) @ want
            feet.append((G['foot.l'][:3, 3].copy(), G['foot.r'][:3, 3].copy()))
            mats = [S @ G[jn] @ ibm_ref[jn] for jn in joints]
            frames.append(np.stack([m[:3, :4] for m in mats]))
        # Velocidade da caminhada: quanto o pé de apoio anda para trás.
        zs = np.array([[f[0][2], f[1][2]] for f in feet]) * scale
        speed = float((zs.max(0) - zs.min(0)).mean() * 2 / dur) if ('Andando' in name or 'Correndo' in name) else 0.0
        clips[name] = {'start': start, 'frames': n, 'duration': round(n / FPS, 4), 'loop': loop,
                       'speed': round(speed, 3)}
        print(f'{name:9s} {source:10s} {n:3d} quadros  velocidade {speed:.2f} m/s')
    frames = np.stack(frames)  # quadros × juntas × 3 × 4

    # ------------------------------------------------------------ vara de pesca
    def rod_geometry():
        hs = joints.index('handslot.r')
        B = bind['handslot.r']
        d = hand_dir_local / np.linalg.norm(hand_dir_local)
        side = np.cross(d, [0, 1, 0] if abs(d[1]) < 0.9 else [1, 0, 0])
        side /= np.linalg.norm(side)
        up = np.cross(side, d)
        L = 2.3 / scale
        pos, nor, idx = [], [], []
        seg = 6
        for k in range(seg):
            a = 2 * math.pi * k / seg
            ring = side * math.cos(a) + up * math.sin(a)
            for t, r in ((-0.25 / scale, 0.018 / scale), (L, 0.005 / scale)):
                p = d * t + ring * r
                pos.append((B @ np.append(p, 1))[:3])
                nor.append(B[:3, :3] @ ring)
        for k in range(seg):
            a, b = 2 * k, 2 * ((k + 1) % seg)
            idx += [a, b, a + 1, b, b + 1, a + 1]
        return np.array(pos), np.array(nor), np.array(idx), hs

    # ------------------------------------------------------------ malhas
    blobs = []
    offset = 0

    def put(arr):
        nonlocal offset
        b = arr.tobytes()
        pad = (-len(b)) % 4
        blobs.append(b + b'\0' * pad)
        at = offset
        offset += len(b) + pad
        return at

    models = []
    images = []
    rod = rod_geometry()
    for mi, name in enumerate(MODELS):
        glb = GLB(PACK / 'Characters/gltf' / f'{name}.glb')
        skin = glb.j['skins'][0]
        remap = np.array([joints.index(glb.nodes[k]['name']) for k in skin['joints']])
        for i, m in enumerate(glb.acc(skin['inverseBindMatrices'])):
            jn = glb.nodes[skin['joints'][i]]['name']
            assert np.abs(m.reshape(4, 4).T - ibm_ref[jn]).max() < 1e-3, (name, jn)
        P, N, U, Jt, W, I = [], [], [], [], [], []
        base = 0
        for mesh in glb.j['meshes']:
            for prim in mesh['primitives']:
                at = prim['attributes']
                p = glb.acc(at['POSITION'])
                P.append(p)
                N.append(glb.acc(at['NORMAL']))
                U.append(glb.acc(at['TEXCOORD_0']))
                Jt.append(remap[glb.acc(at['JOINTS_0']).astype(np.int64)])
                W.append(glb.acc(at['WEIGHTS_0']).astype(np.float32))
                I.append(glb.acc(prim['indices'])[:, 0].astype(np.int64) + base)
                base += len(p)
        # A vara entra como mais um pedaço, preso 100% na mão direita (uv negativo).
        rp, rn, ri, hs = rod
        P.append(rp)
        N.append(rn)
        U.append(np.full((len(rp), 2), -1.0))
        Jt.append(np.tile([hs, 0, 0, 0], (len(rp), 1)))
        W.append(np.tile([1.0, 0, 0, 0], (len(rp), 1)))
        I.append(ri + base)
        P, N, U, Jt, W, I = (np.concatenate(x) for x in (P, N, U, Jt, W, I))
        W = W / np.maximum(W.sum(1, keepdims=True), 1e-6)
        n = len(P)
        assert n < 65536
        models.append({
            'name': name,
            'vertices': n,
            'indices': len(I),
            'position': put(P.astype(np.float32)),
            'normal': put(np.clip(np.round(np.pad(N, ((0, 0), (0, 1))) * 127), -127, 127).astype(np.int8)),
            'uv': put(np.clip(np.round((U + 1) / 3 * 65535), 0, 65535).astype(np.uint16)),
            'joints': put(Jt.astype(np.uint8)),
            'weights': put(np.clip(np.round(W * 255), 0, 255).astype(np.uint8)),
            'index': put(I.astype(np.uint16)),
            'height': round(float(P[:, 1].max() * scale), 3),
        })
        images.append(glb.image(0).convert('RGBA').resize((TEX_SIZE, TEX_SIZE), Image.LANCZOS))
        print(f'{name:13s} {n:5d} vértices {len(I) // 3:5d} triângulos')

    anim_at = put(frames.astype(np.float16))
    (OUT / 'personagens.bin').write_bytes(b''.join(blobs))
    strip = Image.new('RGBA', (TEX_SIZE, TEX_SIZE * len(images)))
    for i, im in enumerate(images):
        strip.paste(im, (0, i * TEX_SIZE))
    strip.save(OUT / 'personagens.png', optimize=True)
    info = {
        'gerado_por': 'tools/build_characters.py',
        'joints': joints,
        'scale': round(float(scale), 6),
        'fps': FPS,
        'clips': clips,
        'models': models,
        'textureSize': TEX_SIZE,
        'animation': {'offset': anim_at, 'frames': int(frames.shape[0]), 'joints': J},
    }
    (OUT / 'personagens.json').write_text(json.dumps(info, indent=1, ensure_ascii=False) + '\n')
    print(f'personagens.bin: {offset // 1024} KB, {frames.shape[0]} quadros de animação')


if __name__ == '__main__':
    main()
