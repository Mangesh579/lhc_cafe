"""How far down a screenshot has content (Build 8): the last row, as a share of the height, that differs from the page
background (the bottom-left pixel). Pure Python (no Pillow); 8-bit RGB or RGBA, not interlaced, as Playwright writes them."""
import struct, zlib

def fill(path):
    b = open(path, "rb").read(); i, idat = 8, b""
    while i < len(b):
        n, = struct.unpack(">I", b[i:i+4]); t = b[i+4:i+8]; d = b[i+8:i+8+n]
        if t == b"IHDR": w, h, depth, ct, _, _, lace = struct.unpack(">IIBBBBB", d)
        if t == b"IDAT": idat += d
        i += 12 + n
    assert depth == 8 and ct in (2, 6) and not lace, path
    bpp = 3 if ct == 2 else 4; raw = zlib.decompress(idat); stride = w * bpp; prev = bytearray(stride); rows = []
    for y in range(h):
        f = raw[y * (stride + 1)]; line = bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        for x in range(stride):
            a = line[x - bpp] if x >= bpp else 0; up = prev[x]; c = prev[x - bpp] if x >= bpp else 0
            if f == 1: line[x] = (line[x] + a) & 255
            elif f == 2: line[x] = (line[x] + up) & 255
            elif f == 3: line[x] = (line[x] + (a + up) // 2) & 255
            elif f == 4:
                p = a + up - c; pa, pb, pc = abs(p - a), abs(p - up), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else up if pb <= pc else c)) & 255
        rows.append(bytes(line)); prev = line
    bg = rows[-1][:bpp]
    last = max((y for y, r in enumerate(rows) if any(abs(r[x] - bg[x % bpp]) > 6 for x in range(0, stride, bpp * 4))), default=h - 1)
    return round((last + 1) / h, 3)

if __name__ == "__main__":  # self-check: a 4 x 4 image, background below row 1
    import tempfile, os
    def png(rows):
        raw = b"".join(b"\x00" + r for r in rows)
        ch = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
        return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", 4, 4, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw)) + ch(b"IEND", b"")
    bgrow, ink = b"\xfa" * 12, b"\x00" * 12
    p = os.path.join(tempfile.mkdtemp(), "t.png"); open(p, "wb").write(png([ink, ink, bgrow, bgrow]))
    assert fill(p) == 0.5, fill(p); print("png_fill self-check ok")
