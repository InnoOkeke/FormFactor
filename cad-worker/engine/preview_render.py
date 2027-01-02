"""
Zero-Dependency 4-View Engineering Preview Renderer (NumPy + Trimesh + zlib PNG).

Renders a crisp 2x2 studio blueprint sheet (Isometric 3/4, Side, Front, Top)
with z-buffering, directional Phong shading, and per-component PBR colors.
Powers both automated visual QA and future multimodal Bedrock Nova Pro self-critique!
"""

from __future__ import annotations

import struct
import zlib
from pathlib import Path
from typing import Sequence

import numpy as np

from engine.builder import BuiltComponent


def _encode_png_rgb(rgb: np.ndarray) -> bytes:
    """Encode a HxWx3 uint8 NumPy array as a valid PNG using stdlib zlib only."""
    h, w, _ = rgb.shape
    raw_rows = b"".join(b"\x00" + rgb[y].tobytes() for y in range(h))

    def _chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", crc)

    ihdr = struct.pack("!IIBBBBB", w, h, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", ihdr)
        + _chunk(b"IDAT", zlib.compress(raw_rows, level=6))
        + _chunk(b"IEND", b"")
    )


def _look_at_basis(eye: np.ndarray, target: np.ndarray, up: np.ndarray):
    fwd = target - eye
    fwd = fwd / (np.linalg.norm(fwd) + 1e-12)
    right = np.cross(fwd, up)
    if np.linalg.norm(right) < 1e-6:
        right = np.array([1.0, 0.0, 0.0])
    else:
        right = right / np.linalg.norm(right)
    cam_up = np.cross(right, fwd)
    cam_up = cam_up / (np.linalg.norm(cam_up) + 1e-12)
    return right, cam_up, fwd


def _render_ortho_view(
    components: Sequence[BuiltComponent],
    view_dir: tuple[float, float, float],
    up_vec: tuple[float, float, float],
    width: int = 440,
    height: int = 320,
    bg_rgb: tuple[int, int, int] = (23, 26, 31),
) -> np.ndarray:
    img = np.zeros((height, width, 3), dtype=np.uint8)
    img[:, :] = bg_rgb
    zbuf = np.full((height, width), -1e18, dtype=np.float32)

    all_verts = []
    for bc in components:
        if len(bc.mesh.vertices) > 0:
            all_verts.append(bc.mesh.vertices)
    if not all_verts:
        return img

    stacked = np.vstack(all_verts)
    vmin = stacked.min(axis=0)
    vmax = stacked.max(axis=0)
    center = 0.5 * (vmin + vmax)
    extent = float(np.linalg.norm(vmax - vmin)) + 1e-6

    vdir = np.array(view_dir, dtype=np.float64)
    vdir = vdir / (np.linalg.norm(vdir) + 1e-12)
    right, cam_up, fwd = _look_at_basis(center + vdir * extent, center, np.array(up_vec, dtype=np.float64))

    # Project all vertices to find tight orthographic framing
    rel_all = stacked - center
    ux_all = rel_all @ right
    uy_all = rel_all @ cam_up
    span_x = max(1e-3, float(ux_all.max() - ux_all.min()))
    span_y = max(1e-3, float(uy_all.max() - uy_all.min()))
    scale = 0.84 * min(width / span_x, height / span_y)
    mid_x = 0.5 * float(ux_all.max() + ux_all.min())
    mid_y = 0.5 * float(uy_all.max() + uy_all.min())

    # Key + rim light directions in world space
    light1 = (right * 0.45 + cam_up * 0.65 - fwd * 0.60)
    light1 /= np.linalg.norm(light1) + 1e-12
    light2 = (-right * 0.60 + cam_up * 0.35 - fwd * 0.25)
    light2 /= np.linalg.norm(light2) + 1e-12

    for bc in components:
        verts = bc.mesh.vertices
        faces = bc.mesh.faces
        if len(verts) == 0 or len(faces) == 0:
            continue

        ch = bc.component.color_hex
        base_col = np.array([int(ch[1:3], 16), int(ch[3:5], 16), int(ch[5:7], 16)], dtype=np.float32)
        is_glass = bc.component.material_code == "acrylic_pmma"

        rel = verts - center
        px = (rel @ right - mid_x) * scale + width * 0.5
        py = height * 0.5 - (rel @ cam_up - mid_y) * scale
        pz = -(rel @ fwd)  # Larger pz = closer to camera

        v0 = verts[faces[:, 0]]
        v1 = verts[faces[:, 1]]
        v2 = verts[faces[:, 2]]
        fn = np.cross(v1 - v0, v2 - v0)
        fn_len = np.linalg.norm(fn, axis=1, keepdims=True) + 1e-12
        fn = fn / fn_len

        # Two-sided Phong-like shading
        d1 = np.abs(fn @ light1)
        d2 = np.abs(fn @ light2)
        intensity = np.clip(0.28 + 0.64 * d1 + 0.22 * d2, 0.2, 1.12).astype(np.float32)

        x0, y0, z0 = px[faces[:, 0]], py[faces[:, 0]], pz[faces[:, 0]]
        x1, y1, z1 = px[faces[:, 1]], py[faces[:, 1]], pz[faces[:, 1]]
        x2, y2, z2 = px[faces[:, 2]], py[faces[:, 2]], pz[faces[:, 2]]

        for i in range(len(faces)):
            min_x = max(0, int(min(x0[i], x1[i], x2[i])))
            max_x = min(width - 1, int(max(x0[i], x1[i], x2[i])) + 1)
            min_y = max(0, int(min(y0[i], y1[i], y2[i])))
            max_y = min(height - 1, int(max(y0[i], y1[i], y2[i])) + 1)
            if min_x >= max_x or min_y >= max_y:
                continue

            denom = (y1[i] - y2[i]) * (x0[i] - x2[i]) + (x2[i] - x1[i]) * (y0[i] - y2[i])
            if abs(denom) < 1e-4:
                continue

            xs = np.arange(min_x, max_x, dtype=np.float32)[None, :]
            ys = np.arange(min_y, max_y, dtype=np.float32)[:, None]

            w0 = ((y1[i] - y2[i]) * (xs - x2[i]) + (x2[i] - x1[i]) * (ys - y2[i])) / denom
            w1 = ((y2[i] - y0[i]) * (xs - x2[i]) + (x0[i] - x2[i]) * (ys - y2[i])) / denom
            w2 = 1.0 - w0 - w1

            inside = (w0 >= -1e-4) & (w1 >= -1e-4) & (w2 >= -1e-4)
            if not np.any(inside):
                continue

            z_interp = w0 * z0[i] + w1 * z1[i] + w2 * z2[i]
            sub_z = zbuf[min_y:max_y, min_x:max_x]
            vis = inside & (z_interp > sub_z)
            if not np.any(vis):
                continue

            shaded = np.clip(base_col * intensity[i], 0, 255).astype(np.uint8)
            sub_img = img[min_y:max_y, min_x:max_x]
            if is_glass:
                sub_img[vis] = (0.55 * shaded + 0.45 * sub_img[vis]).astype(np.uint8)
            else:
                sub_z[vis] = z_interp[vis]
                sub_img[vis] = shaded

    # Subtle 1px industrial border
    img[0, :] = (41, 46, 54)
    img[-1, :] = (41, 46, 54)
    img[:, 0] = (41, 46, 54)
    img[:, -1] = (41, 46, 54)
    return img


def render_4view_sheet(components: Sequence[BuiltComponent], output_path: Path) -> Path:
    """Render a 2x2 studio sheet: [Iso 3/4, Side] / [Front, Top] to PNG."""
    iso = _render_ortho_view(components, (1.0, -1.05, 0.58), (0.0, 0.0, 1.0))
    side = _render_ortho_view(components, (0.0, -1.0, 0.08), (0.0, 0.0, 1.0))
    front = _render_ortho_view(components, (1.0, 0.0, 0.14), (0.0, 0.0, 1.0))
    top = _render_ortho_view(components, (0.0, -0.02, 1.0), (0.0, 1.0, 0.0))

    top_row = np.hstack([iso, side])
    bot_row = np.hstack([front, top])
    grid = np.vstack([top_row, bot_row])
    output_path.write_bytes(_encode_png_rgb(grid))
    return output_path
