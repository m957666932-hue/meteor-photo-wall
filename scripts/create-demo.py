"""Create five labelled, synthetic PNG test cards locally, using only Python's standard library.

Does not change photos.json, stories.json, or download photographs. Preview with ?demo=1.
"""
import json
from pathlib import Path
import struct
import zlib


FONT = {
    'L': ['10000','10000','10000','10000','10000','10000','11111'],
    'O': ['01110','10001','10001','10001','10001','10001','01110'],
    'C': ['01111','10000','10000','10000','10000','10000','01111'],
    'A': ['01110','10001','10001','11111','10001','10001','10001'],
    'T': ['11111','00100','00100','00100','00100','00100','00100'],
    'E': ['11111','10000','10000','11110','10000','10000','11111'],
    'S': ['01111','10000','10000','01110','00001','00001','11110'],
    '0': ['01110','10001','10011','10101','11001','10001','01110'],
    '1': ['00100','01100','00100','00100','00100','00100','01110'],
    '2': ['01110','10001','00001','00010','00100','01000','11111'],
    '3': ['11110','00001','00001','01110','00001','00001','11110'],
    '4': ['00010','00110','01010','10010','11111','00010','00010'],
    '5': ['11111','10000','10000','11110','00001','00001','11110'],
}


def card(width, height, number):
    """A diagnostic color field with framing and a readable LOCAL TEST label."""
    scale, left, top = 4, 32, 40
    pixels = set()
    for pos, char in enumerate(f'LOCAL TEST 0{number}'):
        for row, bits in enumerate(FONT.get(char, [])):
            for col, bit in enumerate(bits):
                if bit == '1':
                    for dy in range(scale):
                        for dx in range(scale):
                            pixels.add((left + pos * 6 * scale + col * scale + dx, top + row * scale + dy))
    palettes = [(60, 105, 170), (160, 70, 100), (50, 140, 125), (165, 120, 55), (105, 70, 165)]
    base = palettes[number - 1]
    rows = []
    for y in range(height):
        row = bytearray([0])
        for x in range(width):
            edge = x < 8 or x >= width - 8 or y < 8 or y >= height - 8
            if (x, y) in pixels or edge:
                rgb = (225, 235, 250)
            elif 24 <= x <= 390 and 28 <= y <= 86:
                rgb = (10, 16, 30)
            else:
                band = ((x // 80 + y // 80 + number) % 2) * 12
                light = 0.45 + 0.5 * (1 - y / height) + 0.25 * x / width
                rgb = tuple(min(255, int(c * light + band)) for c in base)
            row.extend(rgb)
        rows.append(row)

    def chunk(kind, payload):
        return struct.pack('!I', len(payload)) + kind + payload + struct.pack('!I', zlib.crc32(kind + payload) & 0xffffffff)

    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', width, height, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(b''.join(rows))) + chunk(b'IEND', b''))


def create_demo(root):
    dist = root / 'dist'
    names = ['初入大学', '第一次军训', '与朋友相聚', '校园日常', '难忘的瞬间']
    sizes = [(960, 640), (640, 960), (800, 800), (960, 540), (640, 800)]
    photos, chapters, outputs = [], [], {}
    for n, ((width, height), title) in enumerate(zip(sizes, names), 1):
        photo_id = f'local-test-{n:02}'
        src = f'assets/photos/_demo/{photo_id}.png'
        outputs[dist / src] = card(width, height, n)
        photos.append({'id': photo_id, 'src': src, 'title': title,
                       'description': f'LOCAL TEST {n:02} — locally generated calibration card, not a personal photograph.',
                       'photographer': 'Local synthetic test material'})
        chapters.append({'photo': photo_id, 'caption': f'{title} · LOCAL TEST {n:02}',
                         'date': f'示例章节 {n} / 5', 'text': '这是本地生成的测试色卡，用于验证照片比例、光流和故事交互。导入自己的照片后即可替换。'})
    catalogs = {'photos.json': {'photos': photos},
                'stories.json': {'journal': [], 'stories': [{'id': 'my-college', 'title': '我的大学生活 · 本地测试素材',
                                                            'line': 1200, 'chapters': chapters}]}}
    for name, data in catalogs.items():
        outputs[dist / 'demo' / name] = (json.dumps(data, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
    # Validate all destinations before writing. Never overwrite an edited sample.
    for path, contents in outputs.items():
        if path.exists() and path.read_bytes() != contents:
            raise ValueError(f'Refusing to overwrite edited test material: {path}')
    for path, contents in outputs.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        if not path.exists():
            path.write_bytes(contents)
    return len(photos)


if __name__ == '__main__':
    try:
        count = create_demo(Path(__file__).resolve().parents[1])
        print(f'{count} LOCAL TEST cards ready. No photographs downloaded; original catalogs unchanged.')
        print('Run serve.py and open http://localhost:8766/?demo=1#/story/my-college/1')
    except (OSError, ValueError) as error:
        raise SystemExit(str(error))
