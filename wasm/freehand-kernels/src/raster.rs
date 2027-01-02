use core::f64::consts::PI;

const SZ: usize = 48;
const PLANE: usize = SZ * SZ;
const ASPECT_NN: f64 = 0.35;
const MIN_SPREAD: f64 = 0.25;
const NORM_HALF: f64 = 0.65;
const BORDER: f64 = 1.5;
const INNER: f64 = (SZ as f64) - 2.0 * BORDER; // 45.0

#[inline(always)]
unsafe fn bilinear_splat(out: *mut f32, plane_off: usize, px: f64, py: f64, val: f64) {
    let mut ix = px.floor() as isize;
    let mut iy = py.floor() as isize;
    if ix < 0 {
        ix = 0;
    } else if ix > (SZ as isize) - 2 {
        ix = (SZ as isize) - 2;
    }
    if iy < 0 {
        iy = 0;
    } else if iy > (SZ as isize) - 2 {
        iy = (SZ as isize) - 2;
    }
    let fx = (px - ix as f64).clamp(0.0, 1.0);
    let fy = (py - iy as f64).clamp(0.0, 1.0);
    let w00 = (1.0 - fx) * (1.0 - fy);
    let w10 = fx * (1.0 - fy);
    let w01 = (1.0 - fx) * fy;
    let w11 = fx * fy;
    let row0 = plane_off + (iy as usize) * SZ + (ix as usize);
    let row1 = row0 + SZ;
    *out.add(row0) += (val * w00) as f32;
    *out.add(row0 + 1) += (val * w10) as f32;
    *out.add(row1) += (val * w01) as f32;
    *out.add(row1 + 1) += (val * w11) as f32;
}

/// Exact port of rasterizeForCnn() from src/lib/freehandCnn.ts.
/// `xy_ptr`: packed [x0, y0, x1, y1, ...] (f32, screen space y-down).
/// `off_ptr`: length `n_strokes + 1` i32 point offsets (in points, not floats).
/// Writes planes 0..5 to `out_ptr` (planes 5..7 are static COORD_X/COORD_Y pre-filled once).
#[no_mangle]
pub unsafe extern "C" fn rasterize_cnn(
    xy_ptr: *const f32,
    off_ptr: *const i32,
    n_strokes: usize,
    out_ptr: *mut f32,
) {
    core::ptr::write_bytes(out_ptr, 0, 5 * PLANE);

    let n_st = n_strokes.min(128);
    if n_st == 0 {
        return;
    }
    let total_pts = (*off_ptr.add(n_st)) as usize;
    if total_pts == 0 {
        return;
    }

    let mut lx = vec![0.0f64; total_pts];
    let mut ly = vec![0.0f64; total_pts];
    for p in 0..total_pts {
        lx[p] = *xy_ptr.add(p * 2) as f64;
        ly[p] = -(*xy_ptr.add(p * 2 + 1) as f64); // flip_y = 1
    }

    // Moment normalization
    let mut total = 0.0f64;
    let mut cx = 0.0f64;
    let mut cy = 0.0f64;
    for s in 0..n_st {
        let a = *off_ptr.add(s) as usize;
        let b = *off_ptr.add(s + 1) as usize;
        if b <= a {
            continue;
        }
        if b - a == 1 {
            total += 1e-3;
            cx += lx[a] * 1e-3;
            cy += ly[a] * 1e-3;
        }
        for i in (a + 1)..b {
            let dx = lx[i] - lx[i - 1];
            let dy = ly[i] - ly[i - 1];
            let len = (dx * dx + dy * dy).sqrt();
            total += len;
            cx += 0.5 * (lx[i] + lx[i - 1]) * len;
            cy += 0.5 * (ly[i] + ly[i - 1]) * len;
        }
    }

    if total <= 1e-9 {
        lx.fill(0.0);
        ly.fill(0.0);
    } else {
        cx /= total;
        cy /= total;
        let mut sqx = 0.0f64;
        let mut sqy = 0.0f64;
        for s in 0..n_st {
            let a = *off_ptr.add(s) as usize;
            let b = *off_ptr.add(s + 1) as usize;
            if b <= a + 1 {
                continue;
            }
            for i in (a + 1)..b {
                let dx = lx[i] - lx[i - 1];
                let dy = ly[i] - ly[i - 1];
                let len = (dx * dx + dy * dy).sqrt();
                let px = lx[i - 1] - cx;
                let qx = lx[i] - cx;
                let py = ly[i - 1] - cy;
                let qy = ly[i] - cy;
                sqx += len * (px * px + px * qx + qx * qx) / 3.0;
                sqy += len * (py * py + py * qy + qy * qy) / 3.0;
            }
        }
        let sx = (sqx / total).sqrt();
        let sy = (sqy / total).sqrt();
        let mut size = (0.5 * (sx * sx + sy * sy)).sqrt();
        if size < 1e-9 {
            size = 1.0;
        }
        let rx = if sx < MIN_SPREAD * size { MIN_SPREAD * size } else { sx };
        let ry = if sy < MIN_SPREAD * size { MIN_SPREAD * size } else { sy };
        let inv_s12 = 1.0 / (12.0f64).sqrt();
        let size_pow = size.powf(1.0 - ASPECT_NN);
        let kx = inv_s12 / (rx.powf(ASPECT_NN) * size_pow);
        let ky = inv_s12 / (ry.powf(ASPECT_NN) * size_pow);
        for i in 0..total_pts {
            lx[i] = (lx[i] - cx) * kx;
            ly[i] = (ly[i] - cy) * ky;
        }
    }

    // Splat density (ch 0) and 4 undirected orientation bins (ch 1..4)
    let scale_xy = INNER / (2.0 * NORM_HALF);
    for s in 0..n_st {
        let a = *off_ptr.add(s) as usize;
        let end = *off_ptr.add(s + 1) as usize;
        if end <= a {
            continue;
        }
        if end - a == 1 {
            let px = ((lx[a] + NORM_HALF) * scale_xy + BORDER).clamp(0.0, 46.9999);
            let py = ((NORM_HALF - ly[a]) * scale_xy + BORDER).clamp(0.0, 46.9999);
            bilinear_splat(out_ptr, 0, px, py, 1.0);
            for c in 1..=4 {
                bilinear_splat(out_ptr, c * PLANE, px, py, 0.25);
            }
            continue;
        }
        for i in (a + 1)..end {
            let (u0, v0) = (lx[i - 1], ly[i - 1]);
            let (u1, v1) = (lx[i], ly[i]);
            let (du, dv) = (u1 - u0, v1 - v0);
            let nlen = (du * du + dv * dv).sqrt();
            if nlen < 1e-6 {
                continue;
            }
            let px0 = ((u0 + NORM_HALF) * scale_xy + BORDER).clamp(0.0, 46.9999);
            let py0 = ((NORM_HALF - v0) * scale_xy + BORDER).clamp(0.0, 46.9999);
            let px1 = ((u1 + NORM_HALF) * scale_xy + BORDER).clamp(0.0, 46.9999);
            let py1 = ((NORM_HALF - v1) * scale_xy + BORDER).clamp(0.0, 46.9999);
            let (pdx, pdy) = (px1 - px0, py1 - py0);
            let plen = (pdx * pdx + pdy * pdy).sqrt();
            if plen < 1e-6 {
                continue;
            }
            let mut ang = dv.atan2(du);
            if ang < 0.0 {
                ang += PI;
            }
            let bf = (ang / PI) * 4.0;
            let bf_floor = bf.floor();
            let b0 = (bf_floor as isize & 3) as usize;
            let b1 = (b0 + 1) & 3;
            let fb = bf - bf_floor;
            let steps = ((plen / 0.4).ceil() as usize).max(1);
            let w = plen / (steps as f64);
            let w0 = w * (1.0 - fb);
            let w1 = w * fb;
            let p0_off = (1 + b0) * PLANE;
            let p1_off = (1 + b1) * PLANE;
            for t in 0..steps {
                let f = (t as f64 + 0.5) / (steps as f64);
                let px = px0 + pdx * f;
                let py = py0 + pdy * f;
                bilinear_splat(out_ptr, 0, px, py, w);
                bilinear_splat(out_ptr, p0_off, px, py, w0);
                bilinear_splat(out_ptr, p1_off, px, py, w1);
            }
        }
    }

    let mut maxd = 1e-5f32;
    for i in 0..PLANE {
        let v = (*out_ptr.add(i)).sqrt();
        *out_ptr.add(i) = v;
        if v > maxd {
            maxd = v;
        }
    }
    let inv = 1.0 / maxd;
    for i in 0..PLANE {
        *out_ptr.add(i) *= inv;
    }
    for i in PLANE..(5 * PLANE) {
        *out_ptr.add(i) = (*out_ptr.add(i)).sqrt() * inv;
    }
}
